# RFC-001 — Predictive Calendar (Content Intelligence)

> Estado: **revisado el 2026-12-05 (§16); decisiones C1–C8 aprobadas por el PO el mismo día.** Las fases 0 y 1 del motor están en producción como pestaña de Inspiración (v52, `RFC-002`). **Fase A (medición) en producción** (v53: emparejar, medir, validación retroactiva, Predictive Accuracy). La validación mostró que el modelo aún no le gana a adivinar; desde el 2026-12-07 una compuerta de señal limita la confianza (§16.13). **Fase B (calendario MVP) construida el 2026-12-07** (v54; incluye quincena, mes y la generación semanal automática, adelantadas de la fase C). Fases C–D pendientes.
> Fecha: 2026-12-01 · revisión 2026-12-05.
>
> Cuando §16 contradice una sección anterior, manda §16. Las decisiones P1–P8 de `RFC-002` reemplazan a D1 y D3–D7 de §14.
> Alcance: Social Hub → Calendario.
> Construye sobre Contenido maestro (`MODULO-CONTENIDO-MAESTRO.md`, v40) e Inspiración (v47).
>
> Marco obligatorio:
> - `ADR-014`: IA explicable obligatoria.
> - `ADR-015`: aprendizaje sin entrenamiento propietario.
> - `ADR-008`: cola sobre Postgres y pg_cron.
> - `ADR-016`: infraestructura progresiva.
> - `ADR-023`: Claude como proveedor de IA.
>
> Este documento no contiene código ni migraciones aplicadas. Cada fase se implementa por separado, con revisión del PO entre fases (`CLAUDE.md` §8).

---

## 0. Resumen ejecutivo

MAHP propondrá cada semana un calendario de 7, 15 o 30 días. Cada pieza llevará:

- tema, formato, red, hora, guion, copy, CTA, hashtags y recursos;
- un **Predictive Score**;
- un **nivel de confianza**;
- el **porqué** de la recomendación.

Cuando la pieza se publique, MAHP comparará la predicción con el resultado real y ajustará el modelo.

Tres decisiones de diseño, tomadas a partir de los datos reales de hoy:

1. **La IA propone ideas; las cifras las calcula el código.** Claude genera candidatos y escribe guion y copy. El score, las probabilidades y la confianza salen de un modelo estadístico sobre las publicaciones reales del negocio. El modelo nunca inventa un porcentaje (ADR-014, `CLAUDE.md` §6).
2. **El modelo es bayesiano y explicable, no una red entrenada.** Hoy hay unas 150 piezas en total entre 2 empresas, y unas 50 de Instagram por empresa. Eso alcanza para estimar efectos con encogimiento (*shrinkage*) y aprender con cada publicación, pero no para entrenar un modelo de *machine learning* (ADR-015).
3. **Las probabilidades se definen contra el propio negocio.** "Probabilidad de engagement 89 %" no es medible tal cual. Aquí significa: *probabilidad de que la pieza supere la mediana de engagement del negocio en esa red y ese formato*. Así se puede verificar después y calcular la precisión.

El MVP (fases 0 y 1) usa solo:

- datos propios;
- un calendario local curado y búsqueda web con fuentes;
- el motor de IA existente.

La fase avanzada (fase 2) agrega:

- calibración;
- tendencias externas oficiales;
- priors entre empresas del mismo giro;
- exploración controlada.

---

## 1. Diagnóstico de la arquitectura actual

### 1.1 Componentes reutilizables (verificado contra el código, 2026-12-01)

| Componente | Dónde | Se reutiliza para |
|---|---|---|
| Cifras por publicación | `meta_content_insights` (v29), corrida diaria 09:15 UTC | Resultado real de cada pieza |
| Historial de cifras | `content_metric_snapshots` (v40) | Curva de madurez (48 h / 7 días) |
| Archivo de historias | v39, cada 2 h | Historias como formato evaluable |
| Índice de rendimiento | `js/shared/indiceContenido.js` + `_shared/ai/contenido.ts`. Es el percentil ponderado por red y formato en 90 días. | **Base del Predictive Score**: misma escala 0–100 |
| Pesos por empresa | `content_hub_settings` (v40) | Pesos por objetivo |
| Estadísticas diarias de cuenta | `meta_insights_daily` (v29) | Crecimiento de audiencia y alcance base |
| Inspiración entre empresas | v47: `inspiration_items`, giro (`companies.industry`), términos y consentimiento | Priors por giro (fase 2) y patrones emergentes |
| Calendario con IA | `generar-calendario` + `js/shared/ia.js`: descripción, pasos, puesto y publicación a `actividades` | Flujo de aceptar → actividades con responsable por puesto |
| Motor de IA | `_shared/ai/*`: proveedor Anthropic, ledger con presupuestos (v28), `ai_usage`, validación de cifras | Toda llamada a Claude, con presupuesto y registro |
| Conocimiento del negocio | `knowledge_entries` (E4) | Productos, precios y promociones reales para el copy |
| Conversaciones | `messages`, `conversations.ia_intencion` | Mensajes directos e intención de reserva como objetivo y señal (fase 2) |
| Campañas | `campaigns.objective` | Objetivo de la semana |
| Cron + secreto | `cron_secret_ok()` (v29), pg_cron + pg_net | Trabajos programados nuevos |

### 1.2 Fuentes de datos existentes vs. requeridas

| Fuente pedida | Estado | Plan |
|---|---|---|
| Historial del negocio | ✅ ~4 meses de Instagram y Facebook | MVP |
| Comportamiento de la audiencia (horarios) | 🟡 Solo hay hora de publicación vs. resultado. `online_followers` de Instagram no se ha pedido (verificar disponibilidad). | MVP: hora vs. resultado. Fase 2: `online_followers` |
| Temporalidad (día y hora) | ✅ Derivable de `published_at` | MVP |
| Eventos, temporada comercial, puentes, regreso a clases | ❌ No existe. **Las empresas no tienen ciudad ni estado guardados.** | MVP: calendario curado de México + búsqueda web con fuente |
| Tendencias locales y geográficas | ❌ | MVP: búsqueda web con fuente. Fase 2: Google Trends si dan acceso |
| Clima | ❌ | Fase 2. Open-Meteo: su plan gratuito no es para uso comercial y hay que contratar plan. |
| Empresas similares | 🟡 Existe la infraestructura (v47), pero hay 2 empresas y el giro está vacío | Fase 2, con un mínimo de 5 empresas por giro |
| Instagram (tendencias) | 🟡 Solo hay búsqueda de hashtags: 30 por semana por cuenta. Requiere revisión de Meta (*Public Content Access*). No hay endpoint de audios ni tendencias. | Fase 2, tras la revisión |
| TikTok | ❌ No hay API comercial de tendencias. La Research API es para investigación. Los *scrapers* del Creative Center no son oficiales. | **Fuera de alcance** (riesgo de términos de uso) |
| YouTube Shorts | 🟡 La YouTube Data API tiene `videos.list?chart=mostPopular&regionCode=MX`. Es oficial y con cuota gratuita, pero no separa Shorts. | Fase 2 |
| Google Trends | 🟡 La API oficial está en alfa cerrada desde jul-2025 (hay que solicitarla). Las librerías no oficiales se rompieron. | Solicitar acceso ya. Fase 2 si se concede. |
| Conversiones | ❌ MAHP no recibe ventas ni reservas confirmadas | Fase 2: proxy = mensajes con intención `reserva` o `precio` atribuidos a la pieza (§7.4) |
| Vínculo entre lo planeado y lo publicado | ❌ **Carencia crítica**: una actividad no sabe qué publicación la cumplió | Fase 0: emparejamiento automático + confirmación (§8.1) |

### 1.3 Volumen real de datos (consulta de solo lectura, 2026-12-01)

| Empresa | Instagram (reels / carrusel / imagen / historias) | Facebook | Desde |
|---|---|---|---|
| 1 | 44 / 3 / 3 / 2 | 11 (sin alcance) | jul-2026 |
| 2 | 41 / 9 / 0 / 2 | 33 (sin alcance) | jul-2026 |

Consecuencias:

- **Instagram Reels** es el único grupo con muestra útil (unas 40 piezas por empresa).
- Carruseles e imágenes tienen menos de 10 piezas, así que sus predicciones nacen 🟠 o 🔴.
- En Facebook el alcance no está disponible por publicación. Ahí el score usa las métricas que sí hay; nunca se rellena con ceros, igual que en v40.

---

## 2. Definiciones (contrato de las cifras)

Todas las cifras visibles salen de estas definiciones y se pueden recalcular.

| Término | Definición |
|---|---|
| **Grupo de comparación** | Piezas maduras del mismo negocio, red y formato en los últimos 90 días. Es el mismo grupo que el índice de v40. |
| **Índice real** | Índice de Contenido maestro de la pieza (0–100), a 7 días de publicada. Para historias, al expirar. |
| **Predictive Score** | Estimación del índice real que tendrá la pieza (0–100), con intervalo del 80 %. |
| **P(métrica)** | Probabilidad de que la pieza supere la **mediana** del grupo en esa métrica. Las métricas son engagement (tasa), comentarios, compartidos, guardados, reproducciones y mensajes (fase 2). |
| **Precisión de una pieza** | `100 − |Predictive Score − índice real|`. Ejemplo: predicción 85 y resultado 81 dan 96 %. |
| **Predictive Accuracy** | Promedio de la precisión de las piezas evaluadas en el periodo. Se muestra junto con `n`. |
| **Calibración** | Brier score de P(métrica), y la tabla "dijimos 70 % → pasó X %". Es la medida interna para saber si las probabilidades son honestas. |

Texto en la interfaz: **"89 % de probabilidad de superar tu promedio de comentarios"**, no "89 % de comentarios".

---

## 3. Arquitectura

```mermaid
flowchart LR
  subgraph Fuentes
    MI[meta-insights<br/>cifras por pieza] --> MCI[(meta_content_insights<br/>+ snapshots)]
    CTX[contexto semanal<br/>calendario MX + búsqueda web] --> EV[(calendar_events)]
    TR[tendencias<br/>fase 2] --> TS[(trend_signals)]
    INS[(inspiration_items<br/>v47)]
    KB[(knowledge_entries)]
  end

  subgraph Motor["predictive-engine (Edge Function)"]
    F[features<br/>Claude Haiku etiqueta cada pieza] --> CF[(content_features)]
    M[ajuste del modelo<br/>bayesiano, determinista] --> MP[(model_parameters)]
    G[generación<br/>1. candidatos Claude<br/>2. score código<br/>3. selección<br/>4. guion y copy Claude] --> PI[(predictive_items)]
    E[evaluación<br/>empareja pieza publicada<br/>mide resultado] --> PO[(prediction_outcomes)]
  end

  MCI --> F
  CF --> M
  PO --> M
  MP --> G
  EV --> G
  TS --> G
  INS --> G
  KB --> G
  PI -->|aceptar| ACT[(actividades)]
  MCI --> E
  PI --> E
  PI --> UI[Calendario predictivo<br/>Predictive Accuracy]
  PO --> UI
```

Principios:

- **Una sola Edge Function `predictive-engine` con modos.** Sigue el patrón de `meta-insights`:
  - los modos de usuario usan la sesión y RLS;
  - los modos de cron validan con `cron_secret_ok()`.
- **Cola sobre Postgres** (ADR-008). Generar un mes puede pasar de los 150 s de una función. Por eso la petición del usuario solo crea un `predictive_run`, y un *worker* lo procesa por pasos guardando el avance.
- **Determinismo donde importa.** Score, probabilidades, confianza y razones numéricas los calcula TypeScript puro, con pruebas sin red, como `autopilot.ts` y `contenido.ts`.
- **Caché compartida.** Eventos y tendencias se guardan por ciudad o giro, no por empresa. Diez restaurantes de Aguascalientes comparten una sola búsqueda semanal.

---

## 4. Modelo de datos (migración propuesta v48+)

```mermaid
erDiagram
  companies ||--o{ predictive_runs : genera
  predictive_runs ||--o{ predictive_items : contiene
  predictive_items |o--o| actividades : "se acepta como"
  predictive_items |o--o| meta_content_insights : "se cumplió con"
  predictive_items ||--o{ prediction_outcomes : "se mide en"
  meta_content_insights ||--o| content_features : "se etiqueta"
  companies ||--o{ model_parameters : "versiones del modelo"
  calendar_events }o--o{ predictive_items : "motiva"
  trend_signals }o--o{ predictive_items : "motiva"
```

### 4.1 Cambios a tablas existentes

- `companies`:
  - Columnas nuevas: `city text`, `state text`, `country text default 'MX'`, `timezone text default 'America/Mexico_City'`.
  - Las cambia el `company_admin` o el `super_admin` con `set_company_location()` (security definer, igual que `set_company_industry`, v47).
- `actividades`: `predictive_item_id bigint null`, para no perder la trazabilidad al aceptar una pieza.
- `ai_usage.use_case`: admite `'prediccion'`.

### 4.2 Tablas nuevas

| Tabla | Columnas clave | RLS |
|---|---|---|
| `content_features` | `company_id, channel, media_id, version`, `features jsonb` (taxonomía §5.1), `local_weekday`, `local_hour`, `model`, `created_at`. Única por `(channel, media_id, version)`. | Leen los miembros de la empresa; escribe solo service role |
| `calendar_events` | `scope` (`nacional`, `estatal`, `ciudad`, `empresa`), `country, state, city, company_id`, `name`, `starts_on, ends_on`, `kind` (`feriado`, `comercial`, `escolar`, `local`, `deportivo`, `gastronomico`, `clima`), `tags text[]`, `source` (`curado`, `web`, `manual`), `source_url`, `status` (`propuesto`, `confirmado`, `descartado`) | Todos leen los de su ámbito. `super_admin` edita los nacionales. El `company_admin` confirma o descarta en su empresa (tabla de preferencias `company_event_prefs`). |
| `trend_signals` (fase 2) | `source` (`google_trends`, `youtube`, `ig_hashtag`, `mahp_red`, `web`), `geo`, `industry`, `term`, `captured_on`, `value`, `growth_7d`, `acceleration`, `evidence jsonb` (URLs), `expires_at` | Leen todos; escribe service role |
| `predictive_runs` | `company_id, horizon` (`semana`, `quincena`, `mes`), `period_start, period_end`, `status` (`en_cola`, `generando`, `listo`, `error`), `step`, `trigger` (`cron`, `manual`), `requested_by`, `model_version`, `objectives jsonb`, `cost_usd`, `error` | Leen los miembros; crea `company_admin` o `director` mediante la función |
| `predictive_items` | `run_id, company_id, date, time_local, channel, format, pillar, topic, objective`, `title, script, copy, cta, hashtags text[], resources text[]`, `features jsonb`, `predicted jsonb` (`score`, `interval`, `p` por métrica), `confidence` (`muy_alto`, `alto`, `medio`, `experimental`), `reasons jsonb` (§6.4), `signals jsonb` (ids de eventos y tendencias), `is_exploration bool`, `status` (`propuesta`, `aceptada`, `descartada`, `publicada`), `activity_id`, `media_id`, `match_method` (`auto`, `manual`), `matched_at` | Leen los miembros; `status` lo cambian admin y director por RPC |
| `prediction_outcomes` | `item_id`, `horizon_hours` (48, 168), `actual jsonb` (métricas crudas, percentiles e índice), `accuracy`, `brier jsonb`, `measured_at` | Leen los miembros; escribe service role |
| `model_parameters` | `company_id` (null = prior por giro), `industry`, `version`, `params jsonb` (efectos, `k`, sesgo y calibración), `fit_metrics jsonb` (n, precisión, Brier), `active`, `created_at` | Leen los miembros (los de giro solo como agregado); escribe service role |

Todas las tablas son aditivas y no modifican datos existentes (`CLAUDE.md` §3).

---

## 5. Motor predictivo

### 5.1 Taxonomía de cada pieza (features)

Claude Haiku etiqueta una vez cada publicación nueva usando su texto, formato y fecha. En fase 3 se agrega la imagen. Taxonomía cerrada, validada por esquema:

| Feature | Valores (ejemplo) |
|---|---|
| `pilar` | Definidos por empresa (p. ej. "menú", "experiencias", "detrás de cámaras", "promoción", "comunidad"). La IA propone los iniciales y el admin los edita. |
| `gancho` | pregunta, dato, antes/después, humor, tendencia, testimonio, oferta, ninguno |
| `cta` | comentar, compartir, guardar, mensaje, reservar, visitar, ninguno |
| `tiene_promo`, `tiene_precio`, `aparecen_personas` | booleanos |
| `evento` | id de `calendar_events` si la pieza lo aprovecha |
| `formato`, `red`, `dia_semana`, `franja` | Derivados por código: mañana, mediodía, tarde, noche |

Costo: unos 600 tokens por pieza con Haiku 5.5, menos de $0.0005 USD por pieza.

### 5.2 Scoring (determinista)

Para una pieza candidata `x`, con red `r`, formato `f` y features `x₁…xₖ`:

1. **Base.** Mediana del índice del grupo `(r, f)`. Por construcción es ~50.
2. **Efecto de cada feature** (empirical Bayes):

   ```
   d_j = (percentil medio de las piezas del negocio con x_j) − 50
   n_j = cuántas piezas lo tienen
   efecto_j = d_j · n_j / (n_j + k)        k = 5 al inicio (ajustable)
   ```

   Con pocos datos, el efecto se encoge hacia 0 (o hacia el prior del giro en fase 2). Con muchos, manda la historia del negocio.
3. **Score** = `50 + Σ w_j · efecto_j + señal_externa`, recortado a [1, 99]:
   - `w_j` empieza en 1 y lo ajusta el aprendizaje (§7).
   - `señal_externa` (evento o tendencia) tiene tope de +8 puntos y nunca pasa de 🟠 mientras no tenga historial propio. Es una hipótesis, no evidencia.
4. **Intervalo 80 %.** Se obtiene de la dispersión de los residuos del modelo en las piezas del negocio. Se recalcula cada noche.
5. **P(métrica supera la mediana)** por métrica, con Beta-Binomial:

   ```
   prior   Beta(a₀, b₀) = Beta(2, 2)          (centrado en 50 %, débil)
   datos   s = piezas con x_j que superaron la mediana, n = piezas con x_j
   post.   Beta(a₀ + s, b₀ + n − s)  → P = media; ancho = intervalo 80 %
   ```

   Las features se combinan sumando log-odds encogidos. La salida final pasa por la calibración del negocio (§7.2).
6. **Objetivo de la pieza.** Cada objetivo (alcance, engagement, comentarios, compartidos, mensajes, conversión, crecimiento) define pesos de métricas. Ejemplo: "comentarios" pondera comentarios ×3. El score de la pieza usa los pesos de su objetivo, en la misma escala del índice de v40.

### 5.3 Nivel de confianza

Depende de la evidencia efectiva (`n_eff` = piezas comparables que sostienen la predicción) y del ancho del intervalo:

| Nivel | Regla inicial (se recalibra en fase 2) |
|---|---|
| 🟢 Muy alto | `n_eff ≥ 20` y ancho del intervalo ≤ 20 puntos |
| 🟡 Alto | `n_eff ≥ 10` y ancho ≤ 30 |
| 🟠 Medio | `n_eff ≥ 4` |
| 🔴 Experimental | `n_eff < 4`, o la razón principal es una señal externa sin historial, o es la pieza de exploración (§6.3) |

### 5.4 Explicación ("¿Por qué?")

Las razones se arman **desde los términos del modelo**, con su cifra y su `n`. Claude puede redactarlas, pero un validador (como el de `contenido.ts`) rechaza cualquier número que no venga en los datos. Ejemplos:

- "Tus reels con receta superaron tu mediana de compartidos en 7 de 9 casos."
- "Los jueves a las 19:00 tus publicaciones suman +9 puntos de índice (11 piezas)."
- "Empieza la Feria Nacional de San Marcos (18 abr, fuente: …). Experimental: aún no tienes publicaciones sobre la feria."
- "Pocas piezas de este tipo: la recomendamos para aprender (exploración)."

---

## 6. Generación del calendario

### 6.1 Flujo

```mermaid
sequenceDiagram
  participant U as Admin/Director (o cron domingo)
  participant API as predictive-engine
  participant Q as predictive_runs (cola)
  participant W as worker (pg_cron c/min)
  participant C as Claude
  U->>API: generar {horizonte: semana|quincena|mes}
  API->>Q: run en_cola (verifica presupuesto)
  W->>Q: toma run (FOR UPDATE SKIP LOCKED)
  W->>W: 1. contexto: modelo, eventos del periodo, tendencias, objetivos de campaña, conocimiento
  W->>C: 2. candidatos (≈3 por día, cortos, JSON)
  W->>W: 3. score + confianza + razones (código)
  W->>W: 4. selección con diversidad + 1 exploración
  W->>C: 5. guion, copy, CTA, hashtags y recursos solo de las elegidas
  W->>Q: listo (costo, versión del modelo)
  U->>API: aceptar {items, responsables por puesto}
  API->>API: crea actividades (predictive_item_id)
```

### 6.2 Candidatos (Claude)

Claude recibe:

- el resumen del modelo: mejores y peores features con su `n`;
- los pilares;
- eventos del periodo con fuente;
- tendencias (fase 2);
- el objetivo de la campaña activa;
- conocimiento publicado (productos, precios, promociones);
- patrones de Inspiración (v47).

Devuelve **solo** ideas etiquetadas con la taxonomía de §5.1. **No** devuelve cifras. Ya existen las reglas para no inventar precios ni productos (v47 adaptación, E4).

### 6.3 Selección

Se elige 1 pieza por día. Se maximiza la suma de scores, sujeta a:

- **Mezcla de formatos:** máximo 60 % del mismo formato. Ajustable.
- **Rotación de pilares:** el mismo pilar no va dos días seguidos.
- **Objetivo:** respetar la mezcla de objetivos que pidió el usuario.
- **Hora:** la mejor franja del negocio para ese formato y día. Si tiene menos de 4 piezas, se usa la franja general.
- **Exploración:** 1 de cada 7 piezas se elige por *Thompson sampling* sobre los Beta posteriores. Así el sistema aprende de lo que nunca se ha probado. Esa pieza se marca 🔴 Experimental y dice que su fin es aprender.

### 6.4 Detalle de las piezas elegidas (Claude)

Por pieza:

- guion (pasos o tomas);
- copy;
- CTA coherente con el objetivo;
- hashtags: Claude los propone; en fase 2 se validan contra `trend_signals`;
- recursos necesarios;
- responsable por puesto, igual que el calendario actual (`ia.js`).

### 6.5 Modo agencia

Un clic: **semana**, **quincena** o **mes**. Es el mismo pipeline con más días, y el *worker* lo procesa por lotes de 7 días.

Generación automática semanal: opcional por empresa (decisión D2). Corre el domingo a las 06:00 hora local para la semana que empieza el lunes, y deja una notificación.

### 6.6 "Lo que deberías publicar la próxima semana"

Sección propia con las 3–5 oportunidades de mayor score esperado que **no** están en el calendario actual:

- eventos próximos;
- features con efecto alto poco usadas;
- patrones emergentes.

**Patrón emergente** (fase 2): una feature o patrón cuyo rendimiento o frecuencia crece. Se mide con la pendiente de los últimos 14 días contra los 42 anteriores, en la red MAHP (Inspiración, con consentimiento) y en `trend_signals`. Se pide `z ≥ 1.5` y `n ≥ 5`.

Es honesto decir que "detectar tendencias antes de que existan" depende del volumen de la red MAHP y de las fuentes externas de fase 2. Con 2 empresas, esta sección se apoya en eventos y en el historial propio.

---

## 7. Aprendizaje continuo

```mermaid
flowchart LR
  P[Predicción<br/>predictive_items.predicted] --> R[Resultado<br/>índice real a 48 h y 7 d]
  R --> D[Diferencia<br/>prediction_outcomes]
  D --> A[Ajuste nocturno<br/>efectos, k, sesgo, calibración]
  A --> N[Nueva predicción<br/>model_parameters vN+1]
  N --> P
```

### 7.1 Qué se actualiza cada noche (determinista, sin entrenamiento)

1. **Efectos por feature.** Se recalculan con **todas** las piezas maduras del negocio, no solo las planeadas. Cada publicación mejora el modelo.
2. **Sesgo del negocio.** Promedio de `(real − predicho)` de las piezas evaluadas, encogido: `sesgo · n/(n+10)`. Se suma al score.
3. **`k` y `w_j`.** Se eligen por validación *leave-one-out* sobre las piezas del negocio, entre una rejilla pequeña. Es barato con menos de 1,000 piezas.
4. **Calibración de P:** con 50 o más resultados, regresión isotónica por métrica. Antes, solo el ajuste de sesgo.
5. Se guarda una **versión nueva** en `model_parameters` con sus métricas. Si la precisión empeora más de 3 puntos frente a la versión anterior en la validación, se conserva la anterior.

### 7.2 Métricas del modelo

- **Predictive Accuracy**, la cifra del dashboard (§2).
- **Brier score** y tabla de calibración (interna y visible en detalle).
- **Acierto direccional:** de las piezas con P ≥ 70 %, cuántas superaron la mediana.

### 7.3 Predicción vs. resultado por pieza

Cada pieza publicada muestra:

- la predicción inicial (score y P);
- el resultado a 48 h y a 7 días;
- la diferencia y la precisión.

### 7.4 Mensajes y conversiones (fase 2)

- **Mensajes:** son los mensajes nuevos de clientes en las 48 h posteriores a la publicación, contra la base del mismo día de la semana. La atribución es débil y se marca como tal.
- **Conversión (proxy):** son las conversaciones con intención `reserva` o `precio` (E1–E6) en esa ventana. **No hay ventas reales en MAHP**: cualquier cifra de conversión será un proxy y se rotula así.

---

## 8. Integraciones y APIs

### 8.1 Emparejar lo planeado con lo publicado (fase 0, prerrequisito)

Hoy MAHP no publica en Meta: eso requiere `instagram_content_publish` y revisión de la app, y queda fuera de alcance. Por eso, después de cada `meta-insights`, el modo `evaluar`:

- busca una publicación nueva de la misma red y formato, a ±1 día de una pieza aceptada;
- compara el texto: trigram y, si hay duda, Haiku;
- si la coincidencia es ≥ 0.8, la empareja (`match_method = 'auto'`); si no, la deja como **sugerencia** para confirmar con un clic en la ficha de la actividad.

Sin este vínculo no hay precisión que medir.

### 8.2 Edge Function `predictive-engine`

| Modo | Auth | Entrada → salida |
|---|---|---|
| `generar` | sesión: `company_admin`, `director` (D2) | `{horizon, start_date, objectives?}` → `{run_id}` |
| `estado` | sesión | `{run_id}` → avance o piezas |
| `aceptar` | sesión: `company_admin`, `director` | `{item_ids, asignaciones}` → `{actividad_ids}` |
| `regenerar` | sesión | `{item_id}` → pieza nueva para ese día |
| `confirmar_publicacion` | sesión | `{item_id, media_id}` → emparejamiento manual |
| `worker` | cron (cada minuto si hay cola) | procesa runs |
| `features` | cron 10:00 UTC | etiqueta las piezas nuevas |
| `evaluar` | cron 10:30 UTC | emparejar → medir → ajustar el modelo |
| `contexto` | cron sábados 12:00 UTC | eventos por ciudad (búsqueda web) y tendencias |

RPC de lectura (security invoker, RLS): `get_predictive_calendar(run_id)`, `get_predictive_accuracy(days)`, `get_next_week_opportunities()`.

### 8.3 Eventos locales

- **Curado nacional** (seed): días festivos, puentes, Día de las Madres, Buen Fin, Navidad, regreso a clases SEP, vacaciones. El `super_admin` lo mantiene.
- **Por ciudad** (modo `contexto`, semanal): Claude con búsqueda web encuentra eventos de los próximos 45 días. Ejemplos en Aguascalientes: Feria Nacional de San Marcos, eventos del centro, conciertos, partidos y temporadas gastronómicas.
  - Cada evento entra con `source_url` y `status = 'propuesto'`.
  - Sin URL no se guarda.
  - Las fechas sin confirmar se muestran como "por confirmar".
  - El admin puede ocultar un evento para su empresa.
  - Costo: unas 5 búsquedas por ciudad por semana, alrededor de $0.05 USD más tokens, **compartido** entre las empresas de esa ciudad.

### 8.4 Tendencias (fase 2)

| Fuente | Cómo | Límite |
|---|---|---|
| Google Trends | API oficial (alfa) si Google aprueba la solicitud | Por definir |
| YouTube | `videos.list chart=mostPopular regionCode=MX` | Cuota gratuita de la Data API |
| Instagram | `ig_hashtag_search` + `top_media` de los hashtags del giro | 30 hashtags cada 7 días por cuenta; requiere *Public Content Access* |
| Red MAHP | Patrones de `inspiration_items` (v47), solo de empresas que aceptaron los términos | Mínimo 5 empresas por giro |
| Web | Búsqueda web de Claude con fuentes | Señal débil: tope 🟠 |

**Excluido:** TikTok, por no tener API comercial, y *scraping* de cualquier red.

---

## 9. Trabajos programados (UTC; Aguascalientes = UTC−6)

| Hora | Trabajo | Estado |
|---|---|---|
| 09:15 diario | `meta-insights` | existente |
| cada 2 h | historias | existente |
| 10:00 diario | `predictive-engine` → `features` | nuevo |
| 10:30 diario | `predictive-engine` → `evaluar` (emparejar, medir, ajustar) | nuevo |
| 11:00 diario | `inspiracion-diaria` | existente |
| sábado 12:00 | `predictive-engine` → `contexto` | nuevo |
| domingo 12:00 | generación semanal automática (empresas con la opción activa) | nuevo |
| cada minuto | `worker` (sale de inmediato si no hay cola) | nuevo |

---

## 10. Costos estimados (Claude Haiku 5.5: $0.10 / $0.50 por millón de tokens)

| Concepto (por empresa) | Tokens aprox. | USD |
|---|---|---|
| Features: unas 20 piezas nuevas al mes | 12k entrada / 3k salida | ≈ $0.003 |
| Semana: candidatos | 10k / 4k | ≈ $0.003 |
| Semana: detalle de 7 piezas | 8k / 7k | ≈ $0.004 |
| Contexto semanal (compartido por ciudad) | 5 búsquedas + 20k | ≈ $0.06 ÷ empresas de la ciudad |
| **Mes con calendario semanal** | | **≈ $0.05–0.30** |
| Con Opus 5.5 (opción avanzada) | | ≈ ×40 en generación (≈ $1–2 al mes) |

Cabe en el presupuesto actual de $1 al día y $10 al mes por empresa (v28). Todo pasa por el ledger.

---

## 11. Escalabilidad

- **Por empresa, en cola:** `FOR UPDATE SKIP LOCKED` permite varios *workers*. Cada paso es idempotente: si se repite, no se duplica.
- **Caché compartida** de eventos y tendencias por ciudad y giro. El costo externo crece con el número de ciudades, no de empresas.
- **Ajuste del modelo** en TypeScript sobre las piezas del negocio, menos de 1,000 por empresa. Tarda milisegundos y no requiere servidor de ML.
- **Índices:**
  - `predictive_items (company_id, date)`
  - `prediction_outcomes (item_id)`
  - `content_features (company_id, channel)`
- `content_metric_snapshots` es la tabla que más crece. Con más de 1 millón de filas conviene particionar por mes (ADR-016: cuando haga falta, no antes).
- **Límites de Meta:** no aumentan. La evaluación usa lo que `meta-insights` ya trae.

---

## 12. Interfaz (resumen)

- **Calendario → "🔮 Calendario predictivo".**
  - Botones Semana / Quincena / Mes.
  - Una tarjeta por día con formato, red, hora, score (0–100 con intervalo), semáforo de confianza y "¿Por qué?" desplegable.
  - Guion, copy, CTA, hashtags y recursos.
  - Botones Aceptar / Regenerar / Descartar, y "Aceptar todo" con asignación por puesto.
- **"Lo que deberías publicar la próxima semana":** tarjetas de oportunidad con su fuente.
- **Dashboard → "Predictive Accuracy":**
  - precisión promedio con `n`;
  - tendencia por semana;
  - tabla "predicho vs. real";
  - calibración.
  - Mientras `n < 5`, dice "Aún aprendiendo: X piezas evaluadas".
- **Ajustes (admin):**
  - ciudad y estado;
  - giro (v47);
  - pilares;
  - generación automática semanal;
  - mezcla de objetivos por defecto.

---

## 13. Roadmap

| Fase | Contenido | Entregable verificable |
|---|---|---|
| **0 · Cimientos** (≈1 sprint) | Ubicación de la empresa; giro capturado; `content_features` + etiquetado retroactivo de las ~150 piezas; vínculo actividad ↔ publicación (§8.1); `predictive_item_id` | Cada pieza tiene features; cada actividad publicada se puede emparejar |
| **1 · MVP** (≈2–3 sprints) | Modelo v1 (§5.2, solo datos propios); calendario curado MX + eventos por ciudad con fuente; generación semanal/quincenal/mensual; confianza y "¿Por qué?"; aceptar → actividades; evaluación a 48 h y 7 días; Predictive Accuracy básica | Calendario generado y aceptado; a las 3–4 semanas, primera cifra de precisión con `n ≥ 5` |
| **2 · Avanzado** | Calibración isotónica; `online_followers`; YouTube + hashtags de IG (tras la revisión de Meta); Google Trends (si dan acceso); priors por giro (≥ 5 empresas); mensajes y conversión proxy; patrones emergentes; Thompson sampling completo | Brier y precisión mejoran frente a la v1 en la misma muestra |
| **3 · Futuro** | Features de imagen (visión de Claude sobre miniaturas); publicación directa desde MAHP (`instagram_content_publish` + revisión de Meta); clima (plan comercial); multi-marca para agencias | — |

Riesgo principal del calendario: la precisión **no se puede demostrar antes de 3–4 semanas** de piezas aceptadas, publicadas y emparejadas. El producto debe comunicarlo ("aprendiendo"), no esconderlo.

---

## 14. Decisiones del PO antes de construir

| # | Decisión | Recomendación |
|---|---|---|
| D1 | Redacción de las probabilidades | "X % de probabilidad de superar tu promedio de …" (§2) |
| D2 | Quién genera y acepta; generación semanal automática por defecto | Generan y aceptan admin y director. Automática **apagada** por defecto, la activa el admin. |
| D3 | Capturar ciudad y estado (admin) para eventos locales | Sí, obligatorio para activar el módulo |
| D4 | Usar búsqueda web de Claude para eventos, con fuente y "por confirmar" | Sí (costo compartido por ciudad) |
| D5 | Solicitar ya el acceso alfa a Google Trends; excluir TikTok | Sí / sí |
| D6 | Priors entre empresas bajo los términos de v47, con mínimo de 5 empresas por giro | Sí, en fase 2 |
| D7 | Rotular "conversión" como proxy (intención de reserva o precio en mensajes) | Sí, hasta tener una fuente de ventas |
| D8 | Exploración: 1 de cada 7 piezas, experimental para aprender | Sí |
| D9 | Empezar por la fase 0 | Sí: sin ella no hay medición |

---

## 15. Qué este RFC no promete

- Probabilidades "absolutas" ("89 % de engagement"): no son medibles con los datos de Meta. Se usa la definición relativa de §2.
- Tendencias de TikTok, o audios en tendencia de Instagram: no hay acceso oficial.
- Conversiones reales: MAHP no recibe ventas.
- Precisión alta desde el primer día: con 4–40 piezas por formato, la mayoría de las predicciones nacerán 🟠 o 🔴, y la interfaz lo dirá.

## Fuentes externas consultadas (2026-12-01)

- Google Trends API (alfa): https://developers.google.com/search/blog/2025/07/trends-api y https://developers.google.com/search/apis/trends
- Instagram Hashtag Search (límite de 30 hashtags cada 7 días): https://developers.facebook.com/docs/instagram-platform/instagram-api-with-facebook-login/hashtag-search
- TikTok Creative Center y Commercial Content API: https://ads.tiktok.com/help/article/creative-center y https://developers.tiktok.com/products/commercial-content-api
- Búsqueda web en la API de Claude: https://claude.com/blog/web-search-api (precio vigente: página oficial de precios)

---

## 16. Revisión 2026-12-05: estado después de v52 y plan del calendario

### 16.1 Qué ya existe (verificado contra el código y la base, 2026-12-05)

v52 construyó el motor que este RFC proponía, pero lo usa para ideas **diarias** (pestaña 🔮 de Inspiración). Lo que existe se reutiliza tal cual; no habrá un segundo motor.

| Propuesto aquí | Construido en v52 | Diferencia |
|---|---|---|
| `companies.city/state` + `set_company_location` (§4.1) | ✅ igual | Sin `country`/`timezone`: todo es MX y `America/Mexico_City` mientras no haya clientes fuera |
| `calendar_events` con fuente (§4.2, §8.3) | ✅ 25 nacionales + 14 de Aguascalientes, todos con `source_url` | Ocultar evento: `company_event_hidden` en vez de `company_event_prefs` |
| `content_features` + etiquetado (§5.1) | ✅ 363 piezas etiquetadas, cron cada hora | Taxonomía con `tema` cerrado en vez de pilares por empresa |
| Scoring determinista (§5.2) | ✅ `_shared/ai/predictivo.ts` (145 pruebas) | Score = 6 componentes con los pesos del PO (P6), no la suma de efectos con `w_j` |
| Confianza (§5.3) y "¿Por qué?" (§5.4) | ✅ | La confianza aún no usa el ancho del intervalo (no hay intervalo) |
| P(métrica) Beta-Binomial (§5.2.5) | ✅ engagement, compartidos, comentarios, mensajes*, conversión* | Sin calibración (no hay resultados) |
| Emergentes (§6.6) | ✅ 7 días vs. promedio semanal de las 4 anteriores, `trend_snapshots` para aceleración | Sin `z ≥ 1.5`: con el volumen actual, ese umbral nunca se cumpliría |
| Idea → actividad | ✅ acción `publicar` (7 ideas ya enviadas) | Sin `predictive_idea_id` en `actividades` |
| `predictive_runs`, `predictive_ideas`, `predictive_outcomes`, `predictive_model_params` | ✅ tablas creadas | `outcomes` y `model_params` están **vacías**: nadie las llena todavía |
| Búsqueda web con fuente y costo en el ledger | ✅ `anthropic.ts` + `ai_settle(p_extra_cost_usd)` | — |

**Lo que falta para el Predictive Calendar:**

1. Generar 7, 15 o 30 días con fecha, **hora**, **objetivo** y **recursos** por pieza.
2. Aceptar en lote con responsable.
3. **Emparejar** la pieza planeada con la publicación real (§8.1). Es el prerrequisito de todo lo que sigue y **no existe**.
4. Medir el resultado, calcular la Predictive Accuracy y ajustar el modelo.
5. La sección "Lo que deberías publicar la próxima semana".

### 16.2 Lo que enseñaron las dos primeras corridas reales (2026-12-05)

| | Empresa 1 | Empresa 2 (Aguascalientes) |
|---|---|---|
| Piezas propias / de la red | 51 / 62 | 69 / 0 |
| Componentes sin datos | tendencias, geográfico, aceleración | industria, tendencias, aceleración |
| Ideas | 10 | 20 (7 al calendario, 10 descartadas) |
| Rango de scores | 43–57 | 51–59 |
| Costo / duración | $0.0019 / 18 s | $0.0043 / 36 s |

Hallazgos:

- **Los scores están comprimidos alrededor de 50.** Con 3 de 6 componentes vacíos y efectos encogidos, el modelo casi no distingue una idea de otra. Para un calendario esto es un problema: elegir entre 51 y 53 es ruido. Se corrige con datos (aprendizaje, §16.6) y con la validación retroactiva (§16.6.2), **no** inflando la escala.
- **La empresa 2 no tiene red** porque es la única de su giro que comparte. El componente "industria" (30 %) seguirá vacío hasta que haya ≥ 5 empresas del giro o se use toda la red.
- **Tendencias y aceleración están vacías para las dos.** Hacen falta tendencias externas activas (YouTube o hashtags de IG tras la revisión de Meta) y al menos 2 fotos diarias.
- **El costo es mínimo:** un mes completo de calendario cabe en centavos.
- **El uso es real:** 7 ideas ya están en el calendario. Serán las primeras mediciones en cuanto exista el emparejamiento.

### 16.3 Arquitectura

```mermaid
flowchart LR
  subgraph Existente_v52["Ya en producción (v52)"]
    CF[(content_features)]
    EV[(calendar_events)]
    TS[(trend_snapshots)]
    M[predictivo.ts<br/>score · P · confianza · razones]
    D[predictivo diario<br/>Top 20]
  end
  subgraph Nuevo["Nuevo (v53)"]
    CAL[calendario<br/>7/15/30 días]
    W[worker<br/>pasos en cola]
    EMP[emparejar<br/>idea ↔ publicación]
    MED[medir<br/>48 h y 7 d]
    AJ[ajustar<br/>sesgo · pesos · calibración]
    BT[validación retroactiva]
  end
  CF --> M
  EV --> M
  TS --> M
  M --> D
  M --> CAL
  CAL --> W
  W -->|ideas con fecha y hora| PI[(predictive_ideas)]
  PI -->|aceptar| ACT[(actividades)]
  MCI[(meta_content_insights<br/>+ snapshots)] --> EMP
  ACT --> EMP
  EMP --> MED
  MED --> PO[(predictive_outcomes)]
  PO --> AJ
  CF --> BT
  BT --> AJ
  AJ --> MP[(predictive_model_params)]
  MP --> M
  PO --> UI[Dashboard<br/>Predictive Accuracy]
```

Principios (sin cambio): una sola Edge Function `predictivo` con modos; cifras solo por código; cola sobre Postgres; caché de eventos por ciudad.

### 16.4 Modelo de datos (migración v53, propuesta)

Todo es aditivo. No se toca ninguna fila existente.

| Tabla | Cambio | Para qué |
|---|---|---|
| `predictive_runs` | `kind text` (`diario`, `calendario`; las existentes = `diario`), `horizon_days int` (7, 15, 30), `period_start date`, `period_end date`, `step text`, `progress jsonb`. La restricción `unique (company_id, run_date)` pasa a índice único **parcial** `where kind = 'diario'`. Estado nuevo `en_cola`. | Un calendario no choca con la corrida diaria; el *worker* guarda su avance |
| `predictive_ideas` | `fecha date`, `hora time`, `objetivo text` (`alcance`, `engagement`, `comentarios`, `compartidos`, `mensajes`, `conversion`, `crecimiento`), `recursos text[]`, `score_intervalo int[2]`. `rank` admite hasta 62 (30 días + alternativas). | Cada pieza del calendario tiene día, hora y objetivo |
| `actividades` | `predictive_idea_id bigint null references predictive_ideas on delete set null` | Trazabilidad al aceptar (§4.1) |
| `predictive_outcomes` | `predicted_score int`, `predicted_probs jsonb`, `actual jsonb` (cifras crudas), `published_at`, `similitud numeric`, `estado text` (`sugerido`, `confirmado`, `medido_48h`, `medido_7d`) | Predicción congelada vs. resultado; `match_method` ya existe |
| `predictive_settings` (nueva) | `company_id pk`, `auto_semanal bool default false`, `piezas_por_dia int default 1` (1–2), `objetivos jsonb`, `horizonte_default int default 7`, `updated_by`, `updated_at` | Ajustes del calendario. Escriben admin y director. |
| `predictive_model_params` | Sin cambio de columnas. `params` guarda `sesgo`, `k`, `calibracion`; `metrics` guarda `mae`, `brier`, `n`, `origen` (`retroactivo`, `real`). | Versiones del modelo (§7.1.5) |

RPC nuevas (security invoker, solo lectura):

- `get_predictive_accuracy(p_days int)`: precisión media, `n`, Brier por métrica, acierto direccional y serie semanal; separa `retroactivo` de `real`.
- `get_predictive_calendar(p_run_id bigint)`: piezas del calendario con su estado y su resultado si ya existe.

### 16.5 Motor del calendario

**Entrada:** horizonte (7/15/30), fecha de inicio (lunes siguiente por defecto), piezas por día, mezcla de objetivos.

1. **Contexto** (código): el mismo `datosEmpresa()` de v52, más los eventos de **todo** el periodo y las franjas horarias del negocio.
2. **Candidatos** (Claude Haiku, una llamada por bloque de 7 días): unas 4 ideas por día, etiquetadas con la taxonomía, el objetivo y el evento en que se apoyan. No devuelve cifras. El validador de v52 se reutiliza.
3. **Matriz idea × día** (código): cada candidato se califica **para cada día** del bloque, porque temporada, día de la semana y eventos cambian con la fecha. Hoy `subscoreTemporalidad` y `subscoreGeografico` usan "mañana"; reciben la fecha como parámetro.
4. **Asignación** (código, voraz con restricciones):
   - una pieza por día (o dos si `piezas_por_dia = 2`);
   - máximo 60 % del mismo formato y el mismo tema nunca dos días seguidos;
   - la mezcla de objetivos pedida;
   - una idea anclada a un evento solo cae dentro de la ventana del evento;
   - 1 de cada 7 piezas de exploración (la de mayor incertidumbre entre las de score aceptable), marcada 🔴.
5. **Hora** (código): efecto `franja:` (mañana 6–11, mediodía 11–15, tarde 15–19, noche 19–24) por red y formato, con el mismo encogimiento que los demás efectos. Se elige la mejor franja con `n ≥ 4`; si no, la mejor general del negocio; si tampoco, 19:00 con la razón "aún sin datos de horario". Dentro de la franja, la hora mediana de publicación del negocio. *Fase avanzada:* `online_followers` de Instagram.
6. **Detalle** (Claude): guion, copy, CTA, hashtags, **recursos necesarios** y objetivo. Para un mes son 30 llamadas. El *worker* hace los primeros 7 días y el resto se completa en segundo plano (o al abrir la pieza, igual que "Ver guion completo" hoy).
7. **Intervalo del 80 %:** cuantiles de los residuos de la validación retroactiva del negocio (§16.6.2). Mientras no haya residuos, no se muestra intervalo y la confianza no pasa de 🟠.

**Cola:** la petición solo crea el run `en_cola`. Un cron cada minuto (que sale de inmediato si no hay cola) toma un run con `FOR UPDATE SKIP LOCKED`, ejecuta **un paso** (contexto → candidatos del bloque N → asignación → detalle de 6 piezas) y guarda `step`/`progress`. Cada paso es idempotente. Así un mes nunca choca con el límite de 150 s.

**Escala de confianza.** Se mantiene la clave de v52 y se muestra como pide el PO: 🟢 Muy alto · 🟡 Alto · 🟠 Medio · 🔴 Experimental. *(Nota: la escala de color del **score** usa 🔴 para "bajo"; en la confianza 🔴 significa "experimental". Si confunde, se cambia el icono de una de las dos — decisión C6.)*

### 16.6 Aprendizaje continuo

```mermaid
flowchart LR
  P[Predicción congelada<br/>score · P · intervalo] --> E[Emparejar<br/>idea ↔ publicación]
  E --> R[Resultado<br/>índice real 48 h y 7 d]
  R --> D[Diferencia<br/>precisión · aciertos · Brier]
  D --> A[Ajuste nocturno<br/>sesgo · pesos · calibración]
  A --> N[Modelo vN+1<br/>solo si mejora]
  N --> P
```

#### 16.6.1 Emparejar y medir (modo `evaluar`, diario 10:30 UTC, después de `meta-insights`)

1. Ideas aceptadas cuya fecha ya pasó y sin resultado.
2. Candidatas: publicaciones de la misma empresa y red, publicadas entre `fecha − 1` y `fecha + 2` días, de formato compatible.
3. Similitud: trigramas (`pg_trgm`, ya instalado) entre título + copy de la idea y el `caption`. Con ≥ 0.35 y una sola candidata clara → `auto`. Si hay duda → `sugerido`, y en la ficha de la actividad aparece "¿Es esta la publicación?" con un clic para confirmar o elegir otra (`manual`).
4. A las 48 h y a los 7 días se calcula el **índice real** con la misma fórmula de v40 contra el mismo grupo de comparación, y si cada métrica superó la mediana.
5. `precisión = 100 − |score predicho − índice real a 7 d|`; aciertos y Brier por métrica.

#### 16.6.2 Validación retroactiva (*backtest*): precisión desde el primer día

Esperar 3–4 semanas para tener la primera cifra de precisión (riesgo de §13) no es necesario. Las ~170 piezas históricas ya tienen features e índice real. Para cada pieza pasada se predice su índice **solo con los datos anteriores a ella** (validación temporal, sin mirar el futuro) y se compara con lo que pasó.

- Da una **Predictive Accuracy estimada** desde hoy, rotulada "estimada con tu historial (n = X)". Nunca se mezcla con la real.
- Da los residuos para el intervalo del 80 % (§16.5.7).
- Es la vara para aceptar o rechazar cada ajuste del modelo.
- Límite honesto: solo evalúa los componentes que existían en el pasado (historial, temporada, día). Tendencias y eventos locales no tienen historia.

#### 16.6.3 Ajuste nocturno (modo `ajustar`, 11:00 UTC)

1. **Efectos:** se recalculan con todas las piezas maduras (ya ocurre en cada corrida).
2. **Sesgo:** `media(real − predicho) · n/(n+10)`, con `n` = resultados reales.
3. **`k` del encogimiento:** el de menor error retroactivo en la rejilla {3, 5, 8, 12}.
4. **Pesos de los componentes (P6):** parten de los del PO. Con ≥ 15 resultados reales se buscan pesos que reduzcan el error, **acotados a ±50 % del peso del PO** y renormalizados (decisión C7).
5. **Calibración de P:** con ≥ 50 resultados por métrica, regresión isotónica. Antes, nada.
6. La versión nueva solo se activa si el error retroactivo + real **baja al menos 1 punto**. Si no, se conserva la anterior y se guarda el intento en `metrics`.

#### 16.6.4 Predictive Accuracy en el dashboard

- Cifra principal: precisión media de los últimos 30 días **con `n`**; aparte, la estimada retroactiva.
- Serie semanal, tabla "predicho vs. real" por pieza y acierto direccional ("de las piezas con P ≥ 70 %, X % superó tu mediana").
- Mientras `n < 5` reales: "Aún aprendiendo: X piezas evaluadas".

### 16.7 "Lo que deberías publicar la próxima semana"

Tarjetas con las 3–5 oportunidades de mayor score para los próximos 7–14 días que **no** están en el calendario:

- eventos próximos (con fuente) sin pieza planeada;
- features con efecto alto y poco uso reciente ("tus carruseles de detrás de cámaras rinden +12 y no publicas uno desde hace 5 semanas");
- emergentes y tendencias que aceleran (v52), marcados 🔴 si no tienen historial propio.

Sobre "detectar tendencias antes de que existan": con 3 empresas y sin tendencias externas activas, esta sección se apoya sobre todo en eventos y en el historial propio. La interfaz lo dice en vez de prometerlo.

### 16.8 API: Edge Function `predictivo` (modos nuevos)

| Modo / acción | Auth | Entrada → salida |
|---|---|---|
| `calendario` | sesión: admin, director | `{horizon_days, start_date?, objetivos?, piezas_por_dia?}` → `{run_id}` (en cola; 409 si ya hay uno en curso; tope de 3 por día) |
| `estado` | sesión | `{run_id}` → `{status, step, progress}` |
| `aceptar` | sesión: admin, director | `{idea_ids[], asignaciones?: {idea_id: user_id}}` → `{actividad_ids}` (valida que cada persona sea de la empresa) |
| `regenerar_dia` | sesión: admin, director | `{run_id, fecha}` → nueva pieza para ese día |
| `confirmar_publicacion` | sesión: admin, director | `{idea_id, media_id \| null}` → emparejamiento manual o "no se publicó" |
| `ajustes` | sesión: admin | `{auto_semanal, piezas_por_dia, objetivos, horizonte_default}` |
| `worker` | cron | procesa un paso de un run en cola |
| `evaluar` | cron | emparejar → medir 48 h / 7 d |
| `ajustar` | cron | validación retroactiva + versión nueva del modelo |
| `semanal` | cron | encola el calendario de las empresas con `auto_semanal` |

Las acciones `generar`, `detalle`, `publicar`, `descartar` y `contexto` de v52 siguen igual.

### 16.9 Trabajos programados (UTC; centro de México = UTC−6)

| Hora | Trabajo | Estado |
|---|---|---|
| cada hora :05 | `predictivo-features` | existente (v52) |
| 09:15 | `meta-insights` | existente |
| 10:30 | `predictivo` → `evaluar` | nuevo |
| 11:00 | `predictivo` → `ajustar` | nuevo |
| 11:30 / 11:50 | `predictivo-diario` (+ reintento) | existente (v52) |
| sábado 12:00 | `predictivo-contexto` (eventos por ciudad) | existente (v52) |
| domingo 12:00 | `predictivo` → `semanal` (solo empresas con la opción activa) | nuevo |
| cada minuto | `predictivo` → `worker` (sale si no hay cola) | nuevo |

### 16.10 Decisiones del PO antes de construir

| # | Decisión | Recomendación |
|---|---|---|
| C1 | ¿Dónde vive el calendario predictivo? | En **Calendario** ("🔮 Generar calendario"), porque su resultado son actividades. Inspiración se queda con las ideas diarias y emergentes. |
| C2 | Generación semanal automática | **Apagada** por defecto; la activa el admin. Domingo 6:00 am para la semana que empieza el lunes, con notificación. |
| C3 | Piezas por día | 1 por defecto; el admin puede subir a 2. |
| C4 | Mezcla de objetivos por defecto | Si hay campaña activa, la de su objetivo. Si no: 3 engagement, 2 mensajes, 1 alcance y 1 comunidad por semana. |
| C5 | Aceptar | "Aceptar todo" o pieza por pieza. Crea actividades `pendiente` con responsable opcional; el calendario normal sigue siendo editable. |
| C6 | Iconos de confianza | Usar 🟢🟡🟠🔴 como pediste, y cambiar el icono de "score bajo" a ⚪ para que 🔴 solo signifique "experimental". |
| C7 | Aprendizaje de pesos | Empieza con ≥ 15 resultados reales, acotado a ±50 % de los pesos del PO, y solo se activa si baja el error. |
| C8 | Orden de construcción *(todas aprobadas como se recomiendan, 2026-12-05)* | **Medición primero** (emparejar + medir + validación retroactiva + dashboard) en paralelo con el calendario de 7 días. Las 7 ideas ya aceptadas serán los primeros resultados. Después quincena/mes, ajuste nocturno y "próxima semana". |

### 16.11 Roadmap revisado

| Fase | Contenido | Entregable verificable |
|---|---|---|
| **A · Medición** (≈1 sprint) | v53 (`outcomes`, `predictive_idea_id`); modo `evaluar` (emparejar + medir); confirmación en la ficha de actividad; validación retroactiva; Predictive Accuracy en el dashboard | Las 7 ideas ya aceptadas tienen resultado o sugerencia; precisión estimada visible con `n` |
| **B · Calendario MVP** (≈1–2 sprints) | Modo `calendario` con cola y *worker*; matriz idea × día; hora por franja; objetivo y recursos; aceptar en lote; vista en Calendario; ajustes | Semana generada y aceptada en < 3 min; cada pieza con hora, objetivo, confianza y porqué |
| **C · Modo agencia y aprendizaje** | Quincena y mes; `semanal` automático; ajuste nocturno (sesgo, `k`, pesos acotados); intervalo 80 %; "próxima semana" | Una versión del modelo se activa solo si mejora la precisión retroactiva y la real |
| **D · Fuentes y calibración** | Calibración isotónica (≥ 50 resultados); `online_followers`; YouTube y hashtags de IG (tras revisión de Meta); Google Trends si conceden el acceso; priors por giro (≥ 5 empresas); clima con plan comercial | Brier y precisión mejoran frente a la fase C en la misma muestra |

### 16.12 Qué sigue sin prometerse

- Tendencias de TikTok o Facebook externo, audios en tendencia y Google Trends: no hay acceso oficial hoy (P5).
- Probabilidades absolutas ("89 % de engagement"): se mantiene la definición relativa (P1).
- Conversiones reales: solo el proxy rotulado (P4).
- Clima: Open-Meteo requiere plan comercial; queda para la fase D.
- Scores muy separados desde el primer día: con los datos actuales se agrupan entre 45 y 60, y la interfaz debe decirlo.

### 16.13 Laboratorio de señales (2026-12-06/07) y compuerta de señal

**Primera validación retroactiva en producción (v53):**

| | Piezas evaluadas | Error del modelo | Error de decir siempre 50 | Brier de las P (50 % fijo = 0.25) |
|---|---|---|---|---|
| Empresa 1 | 63 | ±19.4 | ±19.1 | 0.23–0.27 |
| Empresa 2 | 79 | ±23.2 | ±23.4 | 0.24–0.28 |

La "precisión" de 81 % y 77 % sonaba bien, pero el modelo **no le gana a adivinar**. Desde ese día, la validación guarda `mae_base` y la interfaz muestra siempre las dos cifras juntas.

**Laboratorio** (fuera de producción, con los datos reales exportados en solo lectura; validación temporal; cada señal sola, encogimiento k = 5). Ganancia en puntos frente a decir siempre 50; positivo = mejor:

| Señal | Empresa 1 | Empresa 2 |
|---|---|---|
| tema | −0.8 | +0.3 |
| gancho | −0.8 | +0.7 |
| CTA | −0.8 | 0 |
| día de la semana | −0.1 | +0.7 |
| franja horaria | −0.1 | −0.1 |
| promo / precio / personas | −1.2 a −1.5 | −0.2 a +0.2 |
| largo del texto, hashtags, pregunta | −1.3 a −1.5 | −0.3 a −0.4 |
| red, formato | −1.4 | −0.3 a −0.5 |
| tendencia reciente de la cuenta (`momentum`) | **+0.6** | −0.2 |
| modelo actual combinado | **−3.4** | +1.0 |

Lectura:

- **Ninguna señal pasa de ±1.5 puntos**, que es ruido con 63–79 piezas.
- **El formato no puede aportar por construcción:** el índice es un percentil *dentro* de su red y formato.
- **Lo que decide el rendimiento no está en el texto** (caption) ni en el calendario: está en lo visual (los primeros segundos del video, la imagen) y en el reparto del algoritmo, que hoy no se observa.
- **Empresa 1 muestra un efecto de época:** las piezas de hace 60+ días promedian 66 y las de menos de 30 días, 49. O la cuenta rendía mejor antes, o las viejas acumularon más. Dos consecuencias:
  - la tendencia reciente es la única señal con algo de ganancia;
  - medir una pieza a 7 días contra piezas maduras puede sesgarla a la baja. Cuando `content_metric_snapshots` (v40, desde el 2026-11-30) tenga historia suficiente, se medirá contra las demás **a la misma edad**.

**Compuerta de señal (en producción desde el 2026-12-07):**

- `senalModelo()` (`_shared/ai/medicion.ts`): hay señal solo si la validación tiene ≥ 30 piezas **y** el modelo le gana a decir siempre 50 por ≥ 1 punto.
- Sin señal:
  - la confianza de todas las ideas es 🔴 *experimental*, tanto en el servidor como en la interfaz, incluso para corridas anteriores;
  - la pestaña muestra el aviso "el score todavía es orientativo", con las dos cifras;
  - cada probabilidad cuyo Brier retroactivo no baje de 0.23 se muestra como "≈ azar" en vez de un porcentaje (el valor calculado queda en la ayuda).
- La compuerta se abre sola cuando los datos muestren señal; no hace falta tocar código.

**Consecuencias para la fase B (calendario):**

1. **El calendario no se vende como predicción mientras la compuerta esté cerrada.** Su valor real hoy:
   - planeación con fechas y eventos con fuente;
   - variedad de formatos y temas;
   - guion, copy, CTA y recursos listos;
   - aceptar en lote.
   El score se muestra como orientativo y solo desempata.
2. **Diseñar el calendario para aprender.** Si las piezas varían a propósito una sola cosa a la vez (gancho, franja, CTA) y todas se miden, cada semana da evidencia limpia en vez de anécdotas. Es la forma más rápida de que la compuerta se abra.
3. **Siguiente señal candidata, a probar en el laboratorio antes de producción:** rasgos visuales de la miniatura o portada con visión de Claude (persona en cámara, producto en primer plano, texto en pantalla). Solo entra al modelo si gana ≥ 1 punto en la validación retroactiva de ambas empresas.
