# MÓDULO — Contenido IA (Centro de Operaciones de Contenido)

> Diseño del módulo antes de implementarlo (`CLAUDE.md` §7). Fecha: 2026-12-09.
> Estado: **F1–F4 implementadas (v65)** a pedido del PO ("continúa con todo"). Las tablas de las tres fases van juntas en `supabase_schema_v65.sql`. **F5 (modo oscuro para toda la app) pendiente.**
>
> Decisiones del PO (2026-12-09):
> 1. **Stack actual** (ADR-003): JS vanilla + Supabase + Claude en Edge Functions. No hay React/Next.js.
> 2. **Prompts primero**: Claude entrega guiones, storyboards, copies y prompts para Midjourney, Runway o Veo; no crea ni edita imágenes o videos. El usuario produce el archivo y lo sube a la biblioteca. Integrar una API generadora queda para después.
> 3. **Reutilizar lo existente**: el módulo se liga a `campaigns`, a la base de conocimiento (`knowledge_entries`) y a Campañas con IA. No se duplican datos.

---

## 1. Visión

Contenido IA es la octava pestaña de `empresa.html` (`#tab-contenido`, ya reservada). No es una biblioteca de archivos: es donde el negocio guarda sus materiales, le pide a Claude que produzca contenido con el contexto de su marca y organiza todo por campaña.

| Módulo pedido | Cómo se resuelve | Fase |
|---|---|---|
| 1. Biblioteca de contenido | Tablas `content_assets`, `content_folders` y `content_asset_versions`, más el bucket privado `contenido-ia` | F1 |
| 5. Contexto de marca | `brand_profiles` (tono, paleta, público, objetivos) + `knowledge_entries` (productos y servicios, ya existentes) | F1 |
| 3. Centro de acciones | 12 flujos guiados sobre un mismo motor | F2 |
| 4. Constructor inteligente | Formulario común a todas las acciones (objetivo, audiencia, plataforma…) | F2 |
| 2. Agente de contenido IA | Chat con Claude que usa herramientas (*tool use*) sobre la biblioteca, la marca y las campañas | F3 |
| 6. Centro de campañas | Vista por campaña sobre `campaigns`: materiales, generaciones, calendario y métricas | F4 |
| 7. UX/UI | Diseño limpio con atajos y modo oscuro por *tokens* | F1–F5 |

## 2. Lo que ya existe y se reutiliza

| Existe | Uso en Contenido IA |
|---|---|
| `campaigns` (v2) | `campaign_id` en activos y generaciones; el Centro de campañas lee de aquí |
| `knowledge_entries` (v31) con tipos negocio, producto, servicio, promoción… | Productos, servicios y datos del negocio del contexto de marca: no se vuelven a capturar |
| `companies.industry`, `industry_other`, `city`, `state` | Giro y ubicación del contexto |
| Motor RSIS (`_shared/ai/estrategias.ts`, v62) | La acción "Crear campaña" parte de las estrategias recomendadas |
| Campañas con IA (v60–62) | "Crear campaña" puede enviar la idea ahí en vez de duplicar el flujo |
| `content_library` (v40, Contenido maestro) | Lo mejor publicado en Meta se ofrece como referencia al agente; no se mueve de Redes sociales |
| `meta_content_insights` | Métricas reales en el Centro de campañas |
| `AnthropicProvider` + `SupabaseLedger` | Toda llamada a Claude pasa por el presupuesto de la empresa (`ai_usage`) |
| Helpers `my_role()` / `my_company_id()` | RLS igual que el resto del producto |

## 3. Arquitectura

```
empresa.html  #tab-contenido
   │  (carga diferida al abrir la pestaña)
   ▼
js/shared/contenidoIA/
   index.js         ← renderContenidoIA(supabase, companyId, perfil, idCont): monta la pestaña y su navegación interna
   estado.js        ← estado del módulo (un objeto + suscriptores; equivalente simple a Zustand)
   api.js           ← acceso a datos: consultas Supabase + llamadas a la Edge Function (con caché corta, equivalente a React Query)
   biblioteca.js    ← grid/lista, carpetas, tags, filtros, búsqueda, subida drag & drop, versiones
   marca.js         ← formulario de contexto de marca
   acciones.js      ← Centro de acciones + Constructor (F2)
   agente.js        ← chat del agente (F3)
   campanias.js     ← Centro de campañas (F4)
   ui.js            ← piezas comunes: tarjetas, modales, chips, menú de comandos (Ctrl+K)
   │
   ▼  supabase.functions.invoke('contenido-ia', { accion, ... })
supabase/functions/contenido-ia/index.ts      ← autentica, valida rol, arma contexto, llama a Claude, registra el gasto
supabase/functions/_shared/ai/contenidoIA.ts  ← puro: prompts, esquemas JSON, validación, definición de acciones y herramientas
supabase/functions/_shared/ai/contenidoIA_test.ts
```

Principios:
- **RLS es la única autorización.** La subida va directo del navegador a Storage, con políticas por `company_id`. La Edge Function usa el JWT del usuario para leer, y `service_role` solo para registrar el gasto.
- **Un solo motor de generación.** Las 12 acciones son configuraciones (campos + plantilla de salida) en `contenidoIA.ts`, no 12 funciones distintas. Agregar una acción no requiere tocar el frontend.
- **Salida estructurada.** Claude responde en JSON validado (brief, prompt, copy, CTA, hashtags, storyboard…), y el frontend lo pinta con secciones que se pueden copiar o editar.
- **Carga diferida.** Los submódulos se importan al abrirlos (`import()`), igual que Contenido maestro.

## 4. Esquema de base de datos

Modelo completo del módulo. Como F1–F4 se construyeron juntas, todo quedó en **`supabase_schema_v65.sql`** (el archivo es la fuente de verdad; el bosquejo de abajo es el diseño original). Diferencias con el bosquejo:
- `content_agent_messages.content` es texto.
- Se agregan `tools_used` y `asset_ids`.
- `content_assets.ai_summary_at` es nueva.

```sql
-- Carpetas (anidables)
create table content_folders (
  id          bigint generated always as identity primary key,
  company_id  bigint not null references companies(id) on delete cascade,
  parent_id   bigint references content_folders(id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 80),
  created_by  uuid references profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (company_id, parent_id, name)
);

-- Activos: archivos subidos y textos generados guardados
create table content_assets (
  id              bigint generated always as identity primary key,
  company_id      bigint not null references companies(id) on delete cascade,
  folder_id       bigint references content_folders(id) on delete set null,
  campaign_id     bigint references campaigns(id) on delete set null,
  kind            text not null check (kind in ('imagen','video','audio','pdf','plantilla','texto')),
  origin          text not null default 'subido' check (origin in ('subido','generado')),
  title           text not null check (char_length(title) between 1 and 200),
  description     text check (char_length(description) <= 2000),
  tags            text[] not null default '{}',
  storage_path    text,          -- versión vigente: <company_id>/<asset_id>/v<n>.<ext>
  mime_type       text,
  size_bytes      bigint,
  body            jsonb,         -- contenido de un activo 'texto' (salida de una generación)
  current_version int not null default 1,
  ai_summary      jsonb,         -- análisis del agente (F3)
  generation_id   bigint,        -- FK a content_generations, se agrega más abajo
  created_by      uuid references profiles(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  deleted_at      timestamptz,   -- papelera de 30 días
  fts             tsvector generated always as (
                    setweight(to_tsvector('spanish', f_unaccent(title)), 'A') ||
                    setweight(to_tsvector('spanish', f_unaccent(coalesce(description,''))), 'B')) stored,
  check (storage_path is null or split_part(storage_path, '/', 1) = company_id::text),
  check ((kind = 'texto') = (body is not null))
);
create index on content_assets (company_id, deleted_at, updated_at desc);
create index on content_assets using gin (tags);
create index on content_assets using gin (fts);

-- Versiones (cada reemplazo de archivo o edición de texto)
create table content_asset_versions (
  id           bigint generated always as identity primary key,
  asset_id     bigint not null references content_assets(id) on delete cascade,
  company_id   bigint not null references companies(id) on delete cascade,
  version      int not null,
  storage_path text,
  body         jsonb,
  note         text check (char_length(note) <= 300),
  created_by   uuid references profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  unique (asset_id, version)
);

-- Contexto de marca (una fila por empresa)
create table brand_profiles (
  company_id   bigint primary key references companies(id) on delete cascade,
  description  text check (char_length(description) <= 2000),   -- qué es la empresa, en sus palabras
  audience     text check (char_length(audience) <= 1500),
  tone         text check (char_length(tone) <= 800),
  tone_words   text[] not null default '{}',                    -- p. ej. {cercano, divertido}
  avoid        text check (char_length(avoid) <= 800),          -- lo que la marca nunca dice
  palette      jsonb not null default '[]',                     -- [{nombre, hex}]
  fonts        text check (char_length(fonts) <= 200),
  goals        text check (char_length(goals) <= 1000),
  languages    text[] not null default '{es}',
  updated_by   uuid references profiles(id) on delete set null,
  updated_at   timestamptz not null default now()
);

-- Historial de generaciones (cada acción o constructor ejecutado)
create table content_generations (
  id           bigint generated always as identity primary key,
  company_id   bigint not null references companies(id) on delete cascade,
  action       text not null,            -- 'crear_video', 'crear_copy', 'prompt_midjourney'…
  inputs       jsonb not null,           -- objetivo, audiencia, plataforma, formato, estilo, tono, duración, idioma, asset_ids
  output       jsonb,                    -- brief, prompt, copy, cta, hashtags, storyboard…
  status       text not null default 'ok' check (status in ('ok','fallida')),
  campaign_id  bigint references campaigns(id) on delete set null,
  ai_usage_id  bigint references ai_usage(id) on delete set null,
  created_by   uuid references profiles(id) on delete set null,
  created_at   timestamptz not null default now()
);
alter table content_assets add constraint content_assets_generation_fk
  foreign key (generation_id) references content_generations(id) on delete set null;

-- Agente (F3): hilos y mensajes
create table content_agent_threads (...);   -- id, company_id, title, campaign_id, created_by, timestamps
create table content_agent_messages (...);  -- id, thread_id, company_id, role, content jsonb, tool_calls jsonb, ai_usage_id

-- IA: nuevo caso de uso
alter table ai_usage drop constraint ai_usage_use_case_check;
alter table ai_usage add constraint ai_usage_use_case_check check (use_case in
  ('social_respuesta','playground','calendario','aprendizaje','campanas','contenido','inspiracion','predictivo','contenido_ia'));
```

**Bucket** `contenido-ia`: privado, **50 MB** por archivo (el límite del plan gratuito de Supabase; un video más pesado se comprime antes de subirlo o se guarda como enlace). Tipos permitidos: imágenes, MP4/MOV/WebM, MP3/M4A/WAV y PDF. Ruta: `<company_id>/<asset_id>/v<n>.<ext>`. Se accede con URLs firmadas de 1 hora, como Contenido maestro.

**RLS**: las tablas siguen el mismo patrón que `content_library`.

| Acción | Quién |
|---|---|
| Ver | Todos los miembros de la empresa, más `super_admin` |
| Crear y subir activos, generar contenido | `company_admin`, `director` y `colaborador` |
| Editar o borrar activos | El autor, `company_admin` y `director` |
| Editar `brand_profiles` | `company_admin` y `director` |

Las políticas de Storage comprueban que el primer segmento de la ruta sea `my_company_id()`.

> El rol `colaborador` hoy solo entra a `colaborador.html`. En F1 la pestaña existe solo en `empresa.html`; abrirla a colaboradores sería una decisión aparte.

## 5. Motor de generación (Edge Function `contenido-ia`)

Acciones del endpoint (`body.accion`):

| accion | Qué hace | Fase |
|---|---|---|
| `generar` | Ejecuta una acción del Centro de acciones o el Constructor y guarda una fila en `content_generations` | F2 |
| `analizar_activo` | Claude describe una imagen o un PDF (visión y documentos) y guarda el resultado en `ai_summary` | F3 |
| `agente` | Un turno del chat con herramientas | F3 |

**Contexto que se arma siempre**, en bloques XML como en `campanas-ia`:
- `<marca>`: `brand_profiles`.
- `<informacion_del_negocio>`: `knowledge_entries` publicados.
- `<giro>`: giro y ciudad de la empresa.
- `<campana>`: si se eligió una campaña.
- `<activos>`: los archivos que eligió el usuario.

Todo dato del usuario pasa por `escaparDatos()`.

**Las 12 acciones** comparten el Constructor (objetivo, audiencia, plataforma, formato, estilo, tono, duración, idioma). Cada una agrega sus propios campos y devuelve la salida que le corresponde:

| Acción | Salida |
|---|---|
| Crear video | Brief, guion por escenas, storyboard (toma, duración, texto en pantalla, audio), copy, CTA, hashtags y prompts por escena para Runway y Veo |
| Mejorar imagen | Diagnóstico de la imagen (con visión), mejoras sugeridas y prompt de edición para Midjourney o un editor |
| Crear copy | 3 variantes (corta, media, larga), CTA y ángulo psicológico |
| Crear post social | Copy por plataforma, hashtags, idea visual, mejor horario (de las métricas, si existen) |
| Crear campaña | Usa el motor RSIS: objetivo, estrategia, piezas y calendario; botón "Llevar a Campañas" |
| Crear email | Asunto (3 opciones), preheader, cuerpo y CTA |
| Optimizar SEO | Título, meta descripción, palabras clave locales, estructura de encabezados y texto para Google Business Profile |
| Prompt Midjourney | Prompt en inglés con parámetros (`--ar`, `--style`…) y su explicación en español |
| Prompt Runway | Prompt de movimiento de cámara y escena, duración y referencia de imagen |
| Prompt Veo | Prompt con escena, audio y diálogo |
| Crear presentación | Esquema diapositiva por diapositiva (título, puntos, nota visual) |
| Generar landing page | Estructura y textos por sección; opcional, un HTML simple descargable |

Los prompts para herramientas externas van en inglés, porque esas herramientas responden mejor así, con la explicación en español.

**Modelo y costo:** Haiku para copies y prompts; Sonnet para campaña, video, landing y el agente. Siempre dentro de `ai_company_limits`: si se agota el presupuesto, la respuesta lo dice claramente.

**Agente (F3):** bucle de *tool use* con un máximo de 6 vueltas por turno. Herramientas:
- `buscar_activos(texto, tipo, tags, campaña)`
- `leer_activo(id)`: imagen o PDF como bloque de visión o documento; video y audio solo por título, descripción y notas, porque Claude no ve video.
- `contexto_marca()`
- `listar_campanias()`
- `mejor_contenido_meta()`: lee de Contenido maestro.
- `guardar_borrador(titulo, contenido, campaña)`: crea un activo `texto`, siempre con confirmación del usuario en la interfaz.

El agente nunca publica en redes ni borra nada.

## 6. Frontend y estado

- `estado.js` guarda un objeto `{ vista, filtros, seleccion, carpeta, orden, modo: 'grid'|'lista', generacionActual, hilo }` con `suscribir(fn)` y `fijar(parcial)`. Cada vista vuelve a pintarse cuando cambia la parte del estado que le toca.
- `api.js` mantiene una caché en memoria por clave con vigencia de 60 s y la invalida al escribir. Las subidas muestran progreso y se reintentan.
- **Atajos:** `Ctrl+K` abre el menú de comandos para buscar activos o lanzar una acción, `/` va a la búsqueda y `G` / `L` cambian entre grid y lista.
- **Responsive:** en el celular, el panel de carpetas se vuelve un selector y las acciones aparecen como una cuadrícula de 2 columnas.
- **Modo oscuro (F5):** los colores ya son variables CSS (`04A-DESIGN-TOKENS.md`). Se agrega un juego de valores oscuros con `[data-theme="dark"]` para toda la app, no solo para esta pestaña, y un interruptor en el menú de usuario. Hacerlo solo para una pestaña se vería roto.

## 7. Wireframes

**Escritorio: Biblioteca**
```
┌ Contenido IA ───────────────────────────────────────────────────────────┐
│ [Biblioteca] [Acciones] [Agente] [Campañas] [Marca]      🔎 Ctrl+K      │
├──────────────┬──────────────────────────────────────────────────────────┤
│ 📁 Todo      │ 🔎 Buscar…  [Tipo ▾][Tags ▾][Campaña ▾][Origen ▾]  ▦ ☰   │
│ 📁 Menú      │ ┌──────────────────── Suelta archivos aquí ─────────────┐│
│  └ 📁 Fotos  │ └──────────────────────────────────────────────────────┘│
│ 📁 Reels     │ ┌────┐ ┌────┐ ┌────┐ ┌────┐                             │
│ 📁 Promos    │ │ 🖼 │ │ ▶  │ │ 📄 │ │ ✍️ │   ← tarjetas: miniatura,       │
│ + Carpeta    │ └────┘ └────┘ └────┘ └────┘     título, tags, v3          │
│ 🗑 Papelera  │                                                          │
└──────────────┴──────────────────────────────────────────────────────────┘
  Al elegir un activo se abre un panel lateral: vista previa, versiones,
  tags, campaña y los botones [Analizar con IA] [Usar en acción].
```

**Acciones → Constructor**
```
┌ Crear video ────────────────────────────────────────────────────────────┐
│ Paso 1 Qué      Objetivo [Ventas ▾]  Plataforma [Reels ▾]  Duración [30s]│
│ Paso 2 Para     Audiencia [Familias del centro…]  Idioma [Español ▾]    │
│ Paso 3 Cómo     Estilo [Cinemático ▾]  Tono [de la marca ✓]             │
│ Paso 4 Material [+ Elegir de la biblioteca]  🖼 🖼                       │
│                                              [Generar ✨]  ~ $0.01 USD   │
├─────────────────────────────────────────────────────────────────────────┤
│ Brief │ Guion │ Storyboard │ Copy + CTA │ Hashtags │ Prompts Runway/Veo │
│ …secciones con [Copiar] [Editar]…                                       │
│ [Guardar en biblioteca] [Asignar a campaña] [Llevar al calendario]      │
└─────────────────────────────────────────────────────────────────────────┘
```

**Agente**
```
┌ Hilos ──────┬ Agente de contenido ─────────────────────────────────────┐
│ + Nuevo     │ 🧑 Arma 3 posts para la promo de mariscos con las fotos   │
│ Promo marzo │    de la carpeta Menú                                      │
│ Reels abril │ 🤖 (buscó 6 activos · leyó 3 imágenes)                    │
│             │    Propuesta 1… [Guardar borrador]                         │
│             │ ┌──────────────────────────────────────────────────────┐  │
│             │ │ Escribe… (📎 adjuntar activo)                 [Enviar]│  │
└─────────────┴──────────────────────────────────────────────────────────┘
```

## 8. Plan por fases

Cada fase se publica y el PO la revisa antes de iniciar la siguiente.

| Fase | Entrega | Base de datos | Edge Function |
|---|---|---|---|
| **F1** | Biblioteca completa (subida drag & drop, carpetas, tags, búsqueda, filtros, grid/lista, versiones, papelera) y formulario de Marca | v65: tablas, bucket y RLS | No |
| **F2** | Centro de acciones (12 flujos) y Constructor; historial; guardar en biblioteca, asignar a campaña, llevar al calendario | v66: `content_generations`, `use_case` | `contenido-ia` (`generar`) |
| **F3** | Agente con herramientas; análisis de imágenes y PDF | v67: hilos y mensajes | `agente`, `analizar_activo` |
| **F4** | Centro de campañas: materiales, generaciones, calendario y métricas Meta por campaña | Solo vistas o RPC si hacen falta | No |
| **F5** | Modo oscuro de toda la app, menú de comandos y pulido | No | No |

## 9. Riesgos y límites

- **Almacenamiento:** el plan de Supabase incluye 1 GB de Storage (gratuito) o 100 GB (Pro). Varios videos lo llenan rápido. Se mostrará el uso por empresa y un aviso antes del límite.
- **Video y audio:** Claude no los ve ni los escucha. El agente trabaja con título, descripción y notas.
- **Costo de IA:** cada generación muestra un estimado antes de ejecutarse y descuenta del presupuesto existente.
- **Derechos de imagen:** el agente no inventa testimonios, precios ni reseñas (`CLAUDE.md` §6). En los prompts de imagen evita personas reales identificables y marcas de terceros.
- **Generadores externos:** Midjourney, Runway y Veo cambian su sintaxis seguido. Las plantillas de prompt viven en `contenidoIA.ts` y se pueden actualizar sin tocar el frontend.
