# RFC-004 — Motor Inteligente de Oportunidades IA (basado en Próximas fechas)

> **Fase 1: análisis de la arquitectura existente.** No incluye código.
> Fecha: 2026-12-09. Estado: **Fase 1 cerrada (decisiones del PO en §8) · Fase 2 aplicada (v67, §9) · Fases 3–12 implementadas (v68, §10–§20)**.
> Pedido del PO: motor que detecte oportunidades de contenido a partir de "Próximas fechas" y genere propuestas (FB, IG, Story, Reel, imagen IA), en 12 fases.

---

## 1. Conclusión principal

Una buena parte de lo que pide el motor **ya existe en producción**, repartido entre Contenido Predictivo (v52–v64), el Calendario predictivo (v53–v54), Hashtags (v55–v59), Campañas con IA (v60–v62) y Contenido IA (v65).

Construirlo como un sistema paralelo duplicaría tablas, crons y lógica de puntuación. Eso contradice **ADR-013** ("cadena de eventos, no motor paralelo"). La recomendación es que el motor sea **una capa nueva sobre Predictivo**:
- **Reutiliza:** fechas, relevancia por giro, medición de resultados y el flujo de "llevar al calendario".
- **Agrega:** puntuación por oportunidad, memoria de prompts, análisis de referencias visuales y paquete de propuestas por red.

Hay tres puntos del pedido que **no se pueden cumplir tal cual hoy** (§6, riesgos R1–R3):
1. **Publicar automáticamente en Meta:** la app no pidió los permisos de publicación.
2. **Prometer "probabilidad de conversión":** no hay datos de conversiones, y el modelo actual todavía no supera al azar.
3. **Aprendizaje automático de pesos sin revisión humana:** ADR-015 lo prohíbe.

## 2. Mapa de arquitectura

```
┌──────────────────────── Navegador (GitHub Pages) ─────────────────────────┐
│ empresa.html · directivo.html · colaborador.html · admin.html            │
│ JS vanilla, ES modules, sin build (ADR-003) · js/shared/*.js             │
│  Calendario ─┬─ FullCalendar (actividades)                                │
│              ├─ 💡 Inspiración ─┬─ 🔮 Predictivo (predictivo.js)          │
│              │                  │    └─ ⏰ Próximas fechas  ← AQUÍ VA 🔥   │
│              │                  ├─ Lo Mejor de MAHP (inspiracion.js)      │
│              │                  └─ Tendencias + Hashtags                  │
│              └─ Calendario predictivo (calendarioPredictivo.js)           │
│  Campañas (campaniasIA.js) · Redes sociales (metaInsights, Contenido     │
│  maestro) · Social Hub · Contenido IA (contenidoIA/*)                     │
└──────────────┬──────────────────────────────────────┬────────────────────┘
               │ supabase-js (PostgREST + RLS)        │ functions.invoke
┌──────────────▼──────────────┐      ┌────────────────▼─────────────────────┐
│ Postgres (Supabase)         │      │ Edge Functions (Deno + TypeScript)   │
│ RLS = única autorización    │◄─────┤ predictivo · campanas-ia · hashtags  │
│ my_role()/my_company_id()   │      │ tendencias · inspiracion · contenido-│
│ Storage: contenido, contenido│      │ maestro · contenido-ia · meta-*      │
│ -ia, historias, knowledge…  │      │ _shared/ai/*.ts  (lógica pura + tests)│
│ pg_cron + pg_net (cola, ADR-008)│──►│ AnthropicProvider + SupabaseLedger   │
└─────────────────────────────┘      └────────────┬─────────────────────────┘
                                                  │
                                  Claude (Anthropic) · Meta Graph API · YouTube
```

## 3. Inventario por sistema (lo que pide la Fase 1)

| Sistema | Qué hay hoy | Dónde |
|---|---|---|
| **Backend** | Supabase: Postgres, Storage y Edge Functions en Deno/TypeScript. No hay servidor propio | `supabase/functions/*` |
| **Frontend** | HTML + JS vanilla (ES modules), sin framework ni build, publicado en GitHub Pages | `*.html`, `js/`, `assets/styles.css` |
| **Base de datos** | Postgres con migraciones numeradas `supabase_schema_vN.sql` (última: v66). Multiempresa por `company_id` y RLS | raíz del repo, `docs/DATABASE.md` |
| **ORM** | **No hay ORM**: `supabase-js` (PostgREST) en el navegador y en las funciones; SQL a mano en las migraciones | — |
| **Servicios IA** | Claude con `AnthropicProvider`, presupuesto por empresa (`SupabaseLedger`, `ai_usage`), salida JSON con esquema y búsqueda web. Las cifras las calcula código, no la IA (ADR-014) | `_shared/ai/anthropic.ts`, `ledger.ts`, `models.ts` |
| **Campañas** | `campaigns`. Campañas con IA: investigación de mercado, sugerencias y motor RSIS de 30 estrategias | `campanas-ia`, `_shared/ai/campaniasIA.ts`, `estrategias.ts` |
| **Calendario** | `actividades` (FullCalendar) y `calendar_events` (fechas nacionales y por ciudad). Desde v63, `company_topic_events` (fechas por tema, con búsqueda web); desde v64, `event_industry_relevance` (relevancia por giro); desde v66, hora de inicio | `predictivo`, `_shared/ai/predictivo.ts` |
| **Próximas fechas** | `alertas()` toma eventos de 21 días, `bloqueAlertas()` los pinta, la IA califica la relevancia una vez por giro, y existe búsqueda por tema | `predictivo.js` (~l. 427), `predictivo.ts` (~l. 350) |
| **Ideas y oportunidades** | `predictive_runs`/`predictive_ideas`: top 20 diario con score 0–100 explicado (6 componentes, pesos del PO), probabilidades, confianza y razones. Acciones: detalle (guion, copy, CTA, hashtags), publicar (crea actividad), descartar. En Hashtags, "Oportunidades" con su propio score (v59) | `predictivo`, `hashtags` |
| **Medición** | `predictive_outcomes`: empareja la idea con la publicación real y mide a 48 h y 7 días. Hay backtest (`medicion.ts`) | v53 |
| **Medios** | Buckets `contenido` (Contenido maestro), `historias` (stories archivadas), `knowledge`, `evidencias` y **`contenido-ia`** (v65, biblioteca con análisis de imagen y PDF por Claude) | `contenidoIA/biblioteca.js`, `contenido-ia` |
| **Contenido** | `meta_content_insights` (publicaciones reales y métricas), `content_library` (Contenido maestro con índice), `content_generations` (v65: historial de generaciones con entradas y salida), `brand_profiles` (v65: manual de marca) | v29, v40, v65 |
| **Tendencias** | `trend_sources`, `external_trends` (YouTube e IG hashtags), `inspiration_items` (red MAHP con términos) | `tendencias`, `inspiracion` |
| **Colas y crons** | `pg_cron` + `pg_net` con secreto; cola en Postgres (`predictive_claim_run`, worker cada minuto). No hay event bus, Redis ni colas externas (ADR-008, ADR-016) | v52–v54 |
| **Publicación en Meta** | **No existe.** Solo se lee: insights, mensajes y anuncios. "Publicar" en MAHP significa crear una actividad en el calendario y confirmar después qué publicación la cumplió | — |

## 4. Entidades pedidas vs. lo que ya existe

| Entidad pedida (Fase 2) | Ya existe | Qué faltaría |
|---|---|---|
| Opportunity | Parcial: `predictive_ideas` (idea con `apoyo` = evento) + `alertas` (sin persistir) | Tabla de oportunidad por evento y empresa, con estado y ciclo de vida |
| OpportunityScore | Parcial: `predictive_ideas.subscores/score/reasons` | Desglose de los factores nuevos (afinidad de marca y de campaña) y versión de la fórmula |
| OpportunityAnalysis | No | Contexto usado y explicación (puede ir en jsonb de la oportunidad) |
| EventRelevance | **Sí**: `event_industry_relevance` (v64), por giro | Por empresa (marca y campañas), no solo por giro |
| HistoricalPrompt | **Sí** en esencia: `content_generations` (v65) guarda entradas y salida | Ligarlo con el resultado real (métricas) para rankear |
| MediaReference / MediaAnalysis | **Sí**: `content_assets` + `ai_summary` (v65, imágenes y PDF) | Esquema visual estructurado (visualStyle, colors…) y video por fotogramas |
| GeneratedProposal / GeneratedAsset | Parcial: `predictive_ideas.detail`, `content_generations.output` | Paquete por red (FB, IG, Story, Reel, prompts por tamaño) ligado a la oportunidad |
| ContentRecommendation | Parcial: top 20 de Predictivo | Top 3 de oportunidades (Fase 8) |

## 5. Los 8 disparadores: cómo encajan sin event bus

| Evento de negocio | Mecanismo posible en el stack actual |
|---|---|
| Nueva fecha en el calendario | Trigger `after insert` en `calendar_events` y `company_topic_events` que encola un análisis |
| Fecha a 15 días o menos | Cron diario (ya existe `predictivo-diario`): una pasada que encola los eventos que entran en ventana |
| Campaña creada o actualizada | Trigger en `campaigns` que encola el análisis |
| Imagen o video de inspiración cargado | Trigger en `content_assets` (v65) que encola el análisis visual |
| "Generar ideas" | Acción directa de la función, como `generar` hoy |
| Contenido publicado | Ya existe: la corrida `evaluar` empareja y mide; se encola un re-score |

Patrón propuesto: una tabla `opportunity_jobs` (cola) + un worker por `pg_cron` cada minuto + `pg_net` hacia la función, igual que `predictivo-worker` (ADR-008). Hace falta deduplicación por (empresa, evento, motivo), *debounce* de unos 10 minutos y un tope de trabajos por empresa al día, por costo.

## 6. Riesgos técnicos

| # | Riesgo | Impacto | Mitigación |
|---|---|---|---|
| **R1** | **Publicar o programar en Meta no es posible hoy.** La revisión de la app (13 permisos) no incluye `pages_manage_posts` ni `instagram_content_publish` | Fase 10 bloqueada | "Publicar" = crear actividad en el calendario y confirmar después (flujo actual). Publicar de verdad requiere una nueva revisión de Meta, con videos y semanas de espera |
| **R2** | **El modelo no tiene señal predictiva.** El backtest de v53 dio MAE 19.4 contra 19.1 de "siempre 50"; no hay datos de conversiones ni de clics | No se puede afirmar "probabilidad de conversión" | El score es una **prioridad explicada**, no una predicción. Mantener la puerta de señal y la etiqueta "orientativo"; conversión solo si hay una fuente (Meta Ads, `ads_read`) |
| **R3** | **ADR-015** prohíbe ajustar pesos automáticamente sin revisión humana | Choca con la Fase 12 tal como está escrita | El sistema propone ajustes con evidencia y una persona los aprueba; o se reabre el ADR como decisión del PO |
| **R4** | **Embeddings y búsqueda vectorial:** Anthropic no ofrece embeddings y `pgvector` no está activado | Fase 5 | Opción A: búsqueda de texto completo de Postgres (ya usada en conocimiento y Contenido IA) + ranking por resultados. Opción B: activar `pgvector` + un proveedor de embeddings (nueva clave y costo) |
| **R5** | **Video:** Claude no ve video | Fase 6 (reels, stories) | Extraer 3–5 fotogramas en el navegador (canvas) y analizarlos como imágenes; el ritmo se infiere de duración y cortes, con menos precisión |
| **R6** | **Otra sesión está modificando Predictivo ahora mismo** (`predictivo.ts`, `predictivo.js`, `predictivo/index.ts`, v66) | Conflictos en los mismos archivos | Código nuevo en archivos propios (`oportunidades.ts`, `oportunidadesIA.js`), con un solo punto de montaje en Próximas fechas; coordinar antes de tocar `predictivo.*` |
| **R7** | **Costo de IA por disparador:** 8 eventos × empresas × 5 formatos | Presupuesto diario | Puntuar con código (sin IA). La IA solo genera propuestas para el **top 3** o cuando el usuario lo pide; deduplicación y caché por evento |
| **R8** | **Límite de 150 s** por invocación de Edge Function | Lotes grandes | Cola por pasos (patrón v54/v61) |
| **R9** | **Clean Architecture/DDD en un stack sin framework** | Sobreingeniería | Adaptarlo al patrón probado: dominio puro en `_shared/ai/*.ts` (tipos, reglas y puntuación con tests), casos de uso en la función, repositorios = consultas con `supabase-js`. Los eventos de dominio son filas en la cola |
| **R10** | **Escala** ("millones de publicaciones") | Fase 11 | ADR-016: se diseña para escalar y se construye para la carga real (índices, cola y caché en Postgres). No se agregan Redis ni brokers hasta medir la necesidad |
| **R11** | **Derechos sobre referencias:** "nunca copiar el original" | Fase 6–7 | El análisis guarda solo atributos abstractos (estilo, paleta, composición); el prompt de generación prohíbe reproducir la pieza, logos o personas |

## 7. Dónde se integra y estrategia de implementación

**Integración:**
- **Dominio** `_shared/ai/oportunidades.ts`: clasificación de eventos (las 8 categorías pedidas mapeadas a `calendar_events.kind` + alcance), deduplicación y agrupación, fórmula configurable con explicación, y ranking del top 3.
- **Reutiliza:**
  - de `predictivo.ts`: `alertas`, `claveGiro`, relevancia y `zonaDeEstado`;
  - de `estrategias.ts`: afinidad con estrategias RSIS;
  - de `contenidoIA.ts`: marca, activos y salida estructurada.
- **Función nueva** `oportunidades` con acciones `detectar`, `puntuar`, `proponer` y `decidir`, más el worker de cola. Se evita crecer `predictivo/index.ts` (1,235 líneas, en edición por otra sesión).
- **UI** `js/shared/oportunidadesIA.js`: sección 🔥 Oportunidades IA montada dentro de Próximas fechas, con tarjetas, filtros, ordenamiento, búsqueda, paginación y estados.
- **Datos:** migración nueva (siguiente número libre) con oportunidades, cola, propuestas y su ligadura con `content_generations`, `content_assets` y `actividades`.

**Orden recomendado** (ajusta las 12 fases a lo que ya existe):

| Fase | Contenido | Observación |
|---|---|---|
| 2 | Modelos | Solo las tablas que faltan (§4) |
| 3 | Detección | Reutiliza fechas y relevancia; agrega categorías, deduplicación y caché |
| 4 | Relevancia | Fórmula configurable con factores medibles hoy; los no medibles se muestran como "sin datos", no se inventan |
| 5 | Memoria | Opción A o B según R4 |
| 6 | Referencias visuales | Sobre la biblioteca v65 + fotogramas de video |
| 7–8 | Propuestas y top 3 | La IA solo en el top 3 |
| 9 | UI | En Próximas fechas |
| 10 | Publicación | Calendario + aprobación; Meta solo después de R1 |
| 11 | Escalabilidad | Cola, *rate limit*, auditoría (`audit_log`) y métricas |
| 12 | Inteligencia adaptativa | Según R3 |

## 8. Decisiones que necesito del PO antes de la Fase 2

1. **Integración:** ¿el motor se construye como capa sobre Predictivo, reutilizando sus tablas y crons (recomendado), o como sistema independiente?
2. **Publicación (R1):** ¿la Fase 10 queda como "calendario + aprobación" por ahora? ¿Inicio el trámite de una nueva revisión de Meta para `pages_manage_posts` e `instagram_content_publish`?
3. **Score (R2):** ¿aceptas que el score se presente como **prioridad explicada**, sin porcentajes de "probabilidad de conversión" hasta tener datos reales?
4. **Búsqueda semántica (R4):** ¿texto completo en Postgres (sin costo nuevo, recomendado para empezar), o `pgvector` + proveedor de embeddings (nueva clave y costo mensual)?
5. **Aprendizaje (R3):** ¿los ajustes de pesos los aprueba una persona (respeta ADR-015, recomendado) o reabrimos el ADR?
6. **Coordinación (R6):** ¿espero a que la otra sesión termine con Predictivo antes de tocar `predictivo.js` para montar la sección?

**Respuesta del PO (2026-12-09):**

| Decisión | Respuesta |
|---|---|
| 1 | Capa sobre Predictivo |
| 2 | Publicación = calendario + aprobación; sin trámite nuevo de Meta por ahora |
| 3 | El score es una prioridad explicada |
| 4 | Búsqueda de texto completo en Postgres |
| 5 | Una persona aprueba los ajustes de pesos (ADR-015 se mantiene) |
| 6 | No esperar: se empieza ya, con código en archivos propios |

---

## 9. Fase 2 — Modelo de datos (v67, aplicado 2026-12-09)

**Archivos:**
- `supabase_schema_v67.sql`
- `supabase/functions/_shared/ai/oportunidades.ts`: dominio puro con tipos, value objects, máquina de estados y eventos de dominio.
- `oportunidades_test.ts`: 7 pruebas. Una de ellas compara las enumeraciones con los CHECK del SQL y requiere `--allow-read`.

**DDD aplicado al stack:**

| Pieza | Implementación |
|---|---|
| Aggregate root | `opportunities`, una por (empresa, `event_key`) |
| Entidades hijas | `opportunity_scores`, `opportunity_analyses`, `opportunity_proposals` (+ `proposal_assets`) |
| Value objects | `score()` (entero 0–100), `validarPesos()` (factores conocidos, suma 1), `eventKey()` (`cal:`, `tema:` o `grupo:`), `Categoria` |
| Eventos de dominio | Filas de `opportunity_jobs` con deduplicación (índice único parcial), *debounce* por tipo y reintento exponencial (`siguienteIntento`) |
| Repositorios | Consultas con `supabase-js` en la función (Fase 3) |

**Entidades pedidas → tablas:**

| Entidad pedida | Tabla |
|---|---|
| Opportunity | `opportunities` |
| OpportunityScore | `opportunity_scores` (+ fórmula en `opportunity_formulas`) |
| OpportunityAnalysis | `opportunity_analyses` |
| HistoricalPrompt | `content_generations` (v65) + `opportunity_id` + `fts`, con resultado en `generation_outcomes` |
| MediaReference | `content_assets` (v65) con `purpose = 'inspiracion'` |
| MediaAnalysis | `media_analyses` |
| GeneratedProposal | `opportunity_proposals` |
| GeneratedAsset | `proposal_assets` (rol `resultado`) |
| EventRelevance | `event_industry_relevance` (v64, por giro) + factor `afinidad_marca` por empresa en `opportunity_scores.factors` |
| ContentRecommendation | `opportunity_recommendations` (Top 3 del día) |

**ERD**

```mermaid
erDiagram
  companies ||--o{ opportunities : tiene
  calendar_events |o--o{ opportunities : origina
  company_topic_events |o--o{ opportunities : origina
  campaigns |o--o{ opportunities : "campaña afín"
  opportunity_formulas |o--o{ opportunity_scores : "versión"
  opportunities ||--o{ opportunity_scores : "cálculos"
  opportunities ||--o{ opportunity_analyses : contexto
  opportunities ||--o{ opportunity_proposals : "por formato"
  opportunities ||--o{ opportunity_recommendations : "top 3"
  opportunities |o--o{ content_generations : "prompts"
  opportunity_proposals ||--o{ proposal_assets : archivos
  content_assets ||--o{ proposal_assets : ""
  content_assets ||--o{ media_analyses : "análisis visual"
  opportunity_proposals |o--o| actividades : "programada en"
  opportunity_proposals |o--o| content_generations : "generada por"
  content_generations ||--o| generation_outcomes : "resultado real"
  companies ||--o{ opportunity_jobs : "eventos de dominio"
```

**Estados de una oportunidad**

```mermaid
stateDiagram-v2
  [*] --> detectada
  detectada --> puntuada
  puntuada --> generando
  generando --> propuestas_listas
  generando --> puntuada: falla
  propuestas_listas --> guardada
  propuestas_listas --> aprobada
  guardada --> aprobada
  aprobada --> programada: actividad en calendario
  programada --> publicada: confirmar publicación
  aprobada --> publicada
  detectada --> descartada
  puntuada --> descartada
  propuestas_listas --> descartada
  descartada --> puntuada: restaurar
  puntuada --> vencida: el evento terminó
  publicada --> [*]
  vencida --> [*]
```

**Seguridad:**
- Las 10 tablas tienen RLS: lee la empresa (y `super_admin`); escribe solo la función con service role.
- `opportunity_jobs` está cerrada al navegador.
- Probado como `authenticated` con un `company_admin` real, en una transacción revertida y con `statement_timeout` de 8 s:
  - leer oportunidades y la fórmula global: permitido;
  - insertar oportunidades, leer la cola y modificar `content_generations`: bloqueado.

**Índices:**
- Por empresa y estado, y por empresa y score.
- Cola por (`status`, `run_after`), más un índice único parcial que deduplica.
- GIN en `content_generations.fts`.

**Fórmula global v1** (activa): afinidad con la marca 0.20, afinidad con campañas 0.15, rendimiento 0.15, estacionalidad 0.15, tendencia 0.10, interacción 0.10, conversión 0.05, campañas similares 0.05, eventos similares 0.05.
- Un factor sin datos no se inventa: la Fase 4 lo marca en `missing` y reparte su peso entre los demás.
- Una fórmula nueva entra como `propuesta` y solo se activa con aprobación de una persona.

---

## 10. Fase 3 — Detección (OpportunityDetectionService)

Por pedido del PO (2026-12-09: "continúa con todas las fases"), las fases 3 a 12 se implementaron seguidas. Las aprobaciones que requieren están en §20.

**Archivos:**
- `_shared/ai/oportunidadesDeteccion.ts` (dominio puro);
- `oportunidades/datos.ts` → `eventosProximos()` (repositorio);
- `oportunidades/index.ts` → `analizarEmpresa()` (caso de uso).

**Qué hace:**
- **Lee "Próximas fechas" igual que la pantalla de Predictivo:**
  - fechas automáticas nacionales y de la ciudad de la empresa, sin las ocultas y con la relevancia calificada para su giro (v64);
  - fechas por tema que no estén ocultas (v63).
- **Ventana:** `opportunity_settings.ventana_dias`, 15 días por omisión (regla 2 del PO).
- **Clasifica** en las 8 categorías (`clasificar()`). El título manda cuando es explícito ("Día internacional…", "Final…", "Buen Fin"); si no, decide el tipo de evento y luego el alcance (local, nacional o mundial). Se asigna "Tendencias" cuando ninguna otra categoría aplica y una tendencia externa vigente habla del evento.
- **Agrupa** los eventos del mismo periodo con títulos parecidos (similitud de Jaccard ≥ 0.6 o idénticos sin acentos). El representante es el del calendario curado.
- **Evita duplicados:** una oportunidad por `event_key`, garantizado por `unique(company_id, event_key)`. Las fechas con relevancia "baja" para el giro no se convierten en oportunidades.
- **Relevancia temporal** (0–100):
  - 3 a 10 días de anticipación: 100;
  - en curso: 70;
  - fuera de la ventana: baja;
  - evento terminado: 0.
- **Caché:** `CacheTTL` en memoria (5 min por empresa, mientras la instancia de la función sigue caliente) para el contexto de puntuación. Postgres sigue siendo la fuente de verdad (ADR-016).
- **Eventos de dominio:** detectada, actualizada y vencida, registrados como logs JSON (`evento: 'analisis'`).

## 11. Fase 4 — Motor de relevancia

**Archivo:** `_shared/ai/oportunidadesScore.ts`.
- Score de 0 a 100: **prioridad explicada**, no una probabilidad (decisión 3a).
- Fórmula configurable (`opportunity_formulas`).
- Cada cálculo se guarda en `opportunity_scores`, solo cuando cambia (`cambioRelevante`).

| Factor | Cómo se mide (con datos reales) | Sin datos cuando… |
|---|---|---|
| Afinidad con la marca | Relevancia por giro (alta 85 / media 60 / baja 25); +15 si el manual de marca o el conocimiento hablan del tema | No hay giro calificado ni marca |
| Afinidad con campañas activas | Traslape de fechas (55) + similitud de nombre y objetivo (hasta 45). Liga `campaign_id` si ≥ 40 | No hay campañas activas |
| Rendimiento histórico | Índice medio (v40) de tus publicaciones que mencionan el evento, ajustado hacia 50 cuando hay pocas | Menos de 2 publicaciones |
| Estacionalidad | Relevancia temporal | Nunca falta |
| Tendencia | Similitud con tendencias externas vigentes | No hay tendencias |
| Interacción esperada | Índice medio de tus publicaciones de fechas especiales (`tema` evento o temporada) | Menos de 3 publicaciones |
| Conversión esperada | **Sin fuente hoy** (R2) | Siempre, hasta tener Meta Ads |
| Campañas similares | Campañas pasadas parecidas o del mismo mes | No hay campañas pasadas |
| Interacción con eventos similares | Tasa de aprovechamiento de oportunidades de la misma categoría, más el índice real si se midió | Menos de 2 decisiones |

- Los factores sin datos reparten su peso entre los demás y se listan en `missing`.
- Motivos: los 3 factores que más aportan, cada uno con su evidencia, más un aviso de los factores faltantes.

## 12. Fase 5 — Memoria y prompts históricos

**Archivo:** `_shared/ai/oportunidadesMemoria.ts`.
- **Búsqueda (decisión 4a):** `content_generations.fts` con `websearch` en español, con las palabras del evento unidas por "or". No usa embeddings.
- **Ranking:** 0.55 × rendimiento real (índice en `generation_outcomes`; si no se midió: 62 aprobada, 35 rechazada, 45 sin decidir) + 0.30 × similitud + 0.15 × recencia. Los prompts casi iguales se agrupan.
- **Resultado real:** al marcar una propuesta como publicada y ligarla a una publicación de Meta se guardan alcance, interacciones, clics, CTR, conversiones (si Meta las da) y tasa. El índice se calcula a las 48 h y se vuelve a medir a los 7 días.
- **Uso:** la IA recibe `<memoria>` con lo que funcionó y lo que no funcionó.

## 13. Fase 6 — Referencias visuales

**Archivo:** `_shared/ai/oportunidadesVisual.ts`.
- **Las referencias** son activos de la biblioteca de Contenido IA con `purpose = 'inspiracion'`. Se suben desde 🔥 › Referencias.
- **Imágenes:** Claude las ve directamente (hasta 4.5 MB).
- **Videos** (R5): el navegador extrae 5 fotogramas con canvas y manda la duración.
- **Persistencia:** `media_analyses`, una por versión del activo, con estilo visual, patrones, colores, composición, iluminación, tipografía, ánimo, ritmo, nivel de detalle, enfoque y elementos de marca.
- **Derechos (R11):** se guardan solo atributos abstractos y el prompt prohíbe copiar la pieza.
- **API:** acción `analizar_referencia`. El disparador de imagen la ejecuta solo, por la cola.

## 14. Fase 7 — Propuestas

**Archivo:** `_shared/ai/oportunidadesPropuestas.ts`.
- **Una llamada a Claude** con salida JSON por esquema produce los 5 formatos:
  - Facebook: copy, CTA y hashtags;
  - Instagram: caption, CTA y hashtags;
  - Story: textos, CTA y sticker;
  - Reel: hook, guion, escenas, texto en pantalla y estilo musical;
  - Imagen IA: prompts 1080×1080, 1080×1350 y 1080×1920, con estilo, composición, colores de marca, iluminación y elementos del evento.
- **Contexto que recibe:** marca, conocimiento publicado, campaña afín, memoria, referencias visuales y aprendizajes.
- **Validación:** cada formato se revisa; si la respuesta falla, se reintenta una vez con la corrección.
- **Se guarda en:**
  - `opportunity_proposals`: una fila por formato, versionadas;
  - `content_generations` (`action 'oportunidad'`), con la forma de Contenido IA, así que también aparece en su historial;
  - `opportunity_analyses`: ángulo y contexto usado.
- **Límites:**
  - 10 paquetes por empresa al día (PO 2026-12-10);
  - una generación a la vez por oportunidad (bloqueo optimista);
  - presupuesto de IA propio (`use_case 'oportunidades'`).

## 15. Fase 8 — Ranking y Top 3

**Archivo:** `_shared/ai/oportunidadesRanking.ts`.
- **Prioridades del PO:** conversión 0.30, interacción 0.25, afinidad de marca 0.20, rendimiento 0.15 y tendencia 0.10. Si un factor no tiene datos, no cuenta.
- **Puntaje de ranking:** 60% esas prioridades + 40% el score general.
- **Top 3 diario** (`opportunity_recommendations`):
  - solo oportunidades por decidir y que no han terminado;
  - máximo 2 por categoría;
  - cada una con su motivo.
- **Formatos:** `rank_score` por formato ajusta el puntaje según el índice medio de la empresa en ese canal y grupo (publicación, reel o historia). La pantalla marca el formato recomendado con ★.

## 16. Fase 9 — Interfaz

**Archivo:** `js/shared/oportunidadesIA.js`.
- **Ubicación:** pestaña **Contenido IA › 🔥 Oportunidades** (`contenidoIA/oportunidades.js`, adaptador de la vista). Primero estuvo en Calendario › Inspiración › Contenido Predictivo; el PO pidió moverla el 2026-12-10. No toca `predictivo.js` (R6).
- **Top 3** con evento, prioridad, razón y acceso al contenido generado.
- **Tarjetas** con evento, fecha y días faltantes, categoría, prioridad, motivo y tipo.
  - Estado de generación, con consulta cada 6 s mientras está "generando".
  - "¿Por qué esta prioridad?" muestra los 9 factores con su peso, valor o "sin datos", y su evidencia.
- **Botones:** Generar contenido, Ver propuestas, Publicar, Programar, Guardar, Descartar y Restaurar.
- **Filtros** por categoría, estado y tipo; búsqueda sin acentos; orden por prioridad o fecha; paginación de 8.
- **Panel de propuestas:** pestañas por formato. Se puede copiar, editar (campos principales), aprobar, rechazar con motivo, programar (fecha y hora) y marcar publicada (ligando la publicación real).
- **Referencias** (subir y analizar), **configuración** (ventana y generación automática) y **📊 métricas** del motor.

## 17. Fase 10 — Publicación (decisión 2a)

- **Generar:** propuestas en estado borrador.
- **Guardar:** la oportunidad pasa a guardada.
- **Aprobar o rechazar:** se registra el motivo, que alimenta el aprendizaje.
- **Programar:** crea una actividad en `actividades` con canal, color, descripción completa, campaña afín y responsable. La propuesta pasa a programada.
- **Publicar:** confirma la publicación. Con `media_id` liga el resultado real (`generation_outcomes`).
- **Bitácora:** cada decisión queda en `audit_log`.
- **No publica en Meta** (R1): requiere `pages_manage_posts` e `instagram_content_publish` y una nueva revisión de la app.

## 18. Fase 11 — Escalabilidad y operación (ADR-008, ADR-016)

| Pedido | Implementación |
|---|---|
| Event bus / colas / async | Disparadores de Postgres → `opportunity_enqueue()` → `opportunity_jobs`. Debounce (10 min fechas y campañas, 2 min referencias, 30 min publicaciones) y deduplicación por índice único parcial |
| Workers | Cron `oportunidades-worker` cada minuto, solo si hay trabajo. `opportunity_claim_jobs()` con `for update skip locked`; los trabajos colgados más de 10 min se liberan |
| Retry | `siguienteIntento()`: 1, 4, 16 y 64 min; después, `error` |
| Rate limiting | 30 trabajos por empresa por hora; 10 paquetes de IA al día; "Buscar oportunidades" una vez por minuto |
| Caché | `CacheTTL` (contexto por empresa, 5 min) |
| Vector search | Búsqueda de texto completo en Postgres (decisión 4a) |
| Observabilidad | Logs JSON (`fn: 'oportunidades'`) y `get_opportunity_metrics()` en pantalla |
| Auditoría | `audit_log` |
| Escala | Índices por empresa, estado, score y cola. Solo se usa IA bajo demanda o en el top 3 |

- Un disparador nunca impide guardar la fila de origen: los errores se capturan y quedan como `warning`.

## 19. Fase 12 — Inteligencia adaptativa (decisión 5a, ADR-015)

**Archivo:** `_shared/ai/oportunidadesAprendizaje.ts`.
- **Pesos:** cada lunes (`oportunidades-aprender`) se correlaciona cada factor con el resultado (publicada con índice, aprobada o programada 0.7, descartada 0).
  - Con 20 o más decisiones se guarda una fórmula **`propuesta`**, con cambios de ±0.05 por factor como máximo y su evidencia.
  - El administrador la aprueba o rechaza en 📊 métricas. **Nunca se activa sola.**
- **Contenido:** la siguiente generación recibe ejemplos de lo aprobado y los motivos de rechazo (`<aprendizajes>`).
- **Ranking y selección:** usan la interacción con eventos similares (lo aprobado y lo descartado) y el rendimiento real.

## 20. Decisiones del PO sobre la entrega (2026-12-10)

| Punto | Decisión |
|---|---|
| Despliegue y publicación | Aprobados |
| Ubicación | Se movió a la pestaña Contenido IA › 🔥 Oportunidades (2026-12-10) |
| Generación automática del top 3 | No: las propuestas se generan solo cuando se piden. La opción no se muestra en pantalla (`opportunity_settings.auto_generar` queda en false) |
| Límite de IA | 10 paquetes de propuestas al día por empresa |
| Permisos | Generar y subir referencias: admin, director y colaborador. Decidir: admin y director. Pesos: admin |
