# DATABASE — Marketing Activity Hub Pro

> Capítulo 12 del `PROJECT-BLUEPRINT.md`. Backend: Supabase (PostgreSQL + Row
> Level Security). No hay ORM ni migraciones automatizadas — el esquema vive
> como una secuencia de archivos `supabase_schema_vN.sql` en la raíz del
> proyecto, aplicados manualmente en el SQL Editor de Supabase, en orden.
>
> Última actualización: 2026-10-31.

---

## 1. Convenciones del esquema

- **Multi-tenant por columna, no por schema**: toda tabla operativa lleva `company_id bigint references companies(id)`. El aislamiento entre empresas se aplica con RLS, nunca confiando en que el cliente filtre correctamente.
- **Dos funciones `security definer`** hacen de base para casi todas las políticas, porque permiten leer `profiles` sin quedar atrapadas en su propia regla de seguridad:
  - `my_role() returns text` — el rol del usuario autenticado.
  - `my_company_id() returns bigint` — la empresa del usuario autenticado.
- **`profiles.id` = `auth.users.id`** (relación 1:1, no hay una tabla `users` separada).
- **El historial es append-only por diseño** en varias tablas (`activity_updates`, `points_log`, `audit_log`, `follower_logs`): no se definen políticas de `update`/`delete` para el cliente — solo `insert`, para que sirvan como bitácora confiable.
- **Los triggers usan `security definer`** para escribir en tablas que el rol invocador no podría tocar directamente (ej. un colaborador dispara `award_evidencia_subida()` al subir un archivo, pero no tiene permiso de `insert` directo sobre `points_log`).

---

## 2. `actividades` — la tabla original

Es la única tabla que **predata el sistema de versionado** (viene del `mahp.html` de un solo archivo, antes de que existiera el modelo multiempresa). No tiene un `create table` en ningún `.sql` — solo una cadena de `alter table` que la fue adaptando:

| Columna | Tipo | Agregada en | Notas |
|---|---|---|---|
| `id` | bigint (PK) | original | — |
| `titulo`, `canal`, `fecha`, `color` | text/date | original | Campos del calendario original |
| `descripcion` | text | `v7` | Separado de `canal`, que antes hacía ambas funciones |
| `company_id` | bigint → `companies(id)` | `v2` | Ancla multiempresa |
| `campaign_id` | bigint → `campaigns(id)` | `v2` | Nullable — actividad puede no pertenecer a campaña |
| `assigned_to` | uuid → `profiles(id)` | `v2` | Nullable — sin asignar hasta que alguien la tome |
| `progress_pct` | int, `0–100`, default `0` | `v2` | Sincronizado por trigger, no editado directo por el cliente |
| `status` | text, default `'pendiente'` | `v2` | `pendiente` / `en_progreso` / `completada` |
| `deleted_at` | timestamptz, nullable | `v16` | Soft delete — ver nota abajo |
| `completed_by` | uuid → `profiles(id)`, nullable | `v38` | Quién la marcó completada (trigger `set_actividad_completed_by`, con `auth.uid()`) |
| `authorized_by` (en `activity_updates`, no aquí) | — | — | Ver nota en §4 |

RLS (`v2`, reestructurada en `v16`): `company_admin`/`director` ven toda su empresa; `collaborator` solo `assigned_to = auth.uid()`; ambos filtrados además por `deleted_at is null`. Inserción y edición reservadas a `super_admin`/`company_admin` (políticas `actividades_insert`/`actividades_update`); el colaborador edita indirectamente vía `activity_updates` y un permiso acotado de campos (`actividades_collaborator_update`, `v10`). **Actividades de equipo (`v38`)**: si `assigned_to is null`, todos los `collaborator` de la empresa la ven, la actualizan, reportan avance y suben evidencia (`actividades_select_equipo`, `actividades_update_equipo`, `activity_updates_insert_equipo`, `evidencias_insert_equipo`). `v38` también corrige que `lock_campos_actividad_colaborador` revertía el `status`/`progress_pct` que pone `sync_activity_progress` (ahora la sincronización marca `mahp.sync_progress` y el candado la deja pasar).

**Soft delete (`v16`, corregido en `v18`)**: "eliminar" una actividad desde la app ya no es un `delete` físico — es un `update` que pone `deleted_at = now()`. La política `actividades_delete` (borrado físico real) quedó reservada exclusivamente a `super_admin`, y no se expone en ninguna pantalla — es solo para soporte vía SQL Editor si alguna vez hace falta purgar de verdad. El trigger `lock_campos_actividad_colaborador` (`v10`) se actualizó para que un colaborador tampoco pueda poner `deleted_at` a través de su permiso de editar sus propias tareas.

**Bug de `v16` corregido en `v18`**: como `actividades_select` exige `deleted_at IS NULL`, un `UPDATE` de cliente que mueve `deleted_at` fuera de `NULL` hace que la fila resultante deje de satisfacer esa política de SELECT — y Postgres exige que la fila resultante de un `UPDATE` siga siendo visible según las políticas de SELECT aplicables, además de pasar el `WITH CHECK` de la política de `UPDATE`. El resultado: **ningún rol, ni siquiera `super_admin`, podía marcar `deleted_at` mediante un `.update()` directo del cliente** — RLS lo rechazaba siempre con "new row violates row-level security policy", sin relación con permisos reales. `v18` introduce `soft_delete_actividades(p_ids bigint[])`, una función `security definer` (mismo patrón que `my_role()`/`my_company_id()`) que hace el `UPDATE` internamente evitando la re-evaluación de la política de SELECT contra la fila ya marcada. Tanto la opción "Eliminar" del calendario como la herramienta de borrado en lote del Super Admin (`js/empresa.js`) usan esta función vía `.rpc()` en vez de un `.update()` directo.

---

## 3. Núcleo multiempresa

### `companies` (`v2`)
`id` (PK) · `name` · `active` · `created_at`. Solo `super_admin` crea/desactiva.

### `profiles` (`v2`, redefinida en `v24`)
`id` (PK, = `auth.users.id`) · `role` (`super_admin`/`company_admin`/`director`/`collaborator`) · `company_id` → `companies` (nulo solo para `super_admin`) · `full_name` · `active` (default `true`) · `created_at`.

Desde `v24` (`ADR-021`), `company_id`/`role` son la **empresa activa** de la cuenta, y `active` es la revocación **global** (solo Super Admin). El trigger `guard_profile_update` impide que un usuario cambie su propio `role`/`company_id`/`active`, salvo hacia una membresía activa vía `switch_company()`.

### `company_memberships` (`v24`)
PK (`user_id` → `profiles`, `company_id` → `companies`) · `role` (`company_admin`/`director`/`collaborator`) · `active` (revocación **por empresa**) · `created_at`. Una fila por cada empresa a la que pertenece una cuenta. `my_role()`/`my_company_id()` solo devuelven valor si la empresa activa tiene membresía activa. Inserción solo vía `apply_invite()` (interna); el cliente solo puede editar la columna `active` (`company_admin` de esa empresa, no a sí mismo, o Super Admin). Vista `company_members` (`security_invoker`): miembros por empresa con `full_name`, la usa el frontend en lugar de `profiles.eq('company_id', …)`. RPC: `switch_company(id)`, `my_companies()`.

### `invites` (`v2`, extendida en `v24`)
`id` (PK) · `email` · `role` · `company_id` → `companies` · `invited_by` → `profiles` · `used` (bool) · `created_at`. Política de inserción (`invites_insert`) es la que impone la regla de negocio: `company_admin` solo puede invitar `director`/`collaborator` de **su propia** empresa, nunca otro `company_admin`. Desde `v24`, si el correo ya tiene cuenta, la invitación se aplica al momento (`trg_apply_invite_existing_user`) y queda `used = true`.

### `company_meta_pages` (`v21`, extendida en `v25`)
`id` (PK) · `company_id` → `companies` · `channel` (`facebook`/`instagram`) · `page_id` · `page_access_token` (secreto) · `page_name` · `active` · `status` · `connected_by` → `profiles` · `granted_scopes` · `linked_page_id` · `last_checked_at` · `last_error` · `updated_at` · `created_at`. Única por (`channel`, `page_id`). Sin políticas para `authenticated`: solo el service role lee y escribe (`meta-oauth`, `meta-webhook`, `meta-send-message`). El estado se lee sin token con `my_meta_connections(company_id)`. Instagram es su propia fila; `page_id` es el id de la cuenta de Instagram y `linked_page_id`, su página de Facebook. Conectar, desconectar y cambiar de estado se registra en `audit_log`.

### `meta_oauth_sessions` (`v25`)
`id` (uuid) · `company_id` · `created_by` · `user_token` (secreto) · `pages` (sin tokens) · `expires_at` (10 minutos). Guarda el token de usuario mientras el admin elige entre varias páginas. Solo service role.

---

## 4. Operación: campañas, KPIs, avances, evidencias

### `campaigns` (`v2`)
`id` (PK) · `company_id` → `companies` · `name` · `objective` · `start_date` · `end_date` · `status` (default `'activa'`; la UI ofrece `activa` / `pausada` / `finalizada`).
RLS: leen todos los de la empresa; crean/borran `company_admin` y `super_admin` (`campaigns_write`, v2); **editan** además los `director` de la empresa (`campaigns_update_director`, v36). Al borrar una campaña (v37): `actividades.campaign_id` → `set null` (las actividades se conservan) y `kpis.campaign_id` → `cascade`.

### `kpis` (`v2`)
`id` (PK) · `company_id` → `companies` · `campaign_id` → `campaigns` (nullable — vacío es KPI general de empresa, con valor es "objetivo" de esa campaña) · `name` · `target_value` · `current_value` (default `0`) · `unit` · `period` · `created_at`.

### `activity_updates` (`v2`, extendida en `v13`)
`id` (PK) · `activity_id` → `actividades` · `user_id` → `profiles` (quien reportó) · `progress_pct` (`0–100`) · `note` · `created_at` · `authorized_by` → `profiles` (nullable, `v13`) · `updated_at` (`v8`).

⚠️ **Nota de arquitectura**: esta tabla tiene **dos** columnas `uuid references profiles(id)` (`user_id` y `authorized_by`). Cualquier `.select()` que intente un embed implícito de `profiles` sin especificar cuál relación usar falla en tiempo de ejecución con *"more than one relationship was found"* — ya ocurrió una vez en producción (`js/shared/avances.js`). La forma correcta es `profiles!user_id(full_name)`, fijando la relación explícitamente.

Trigger asociado: `sync_activity_progress()` (`v2`) — cada `insert` aquí actualiza `actividades.progress_pct` y `actividades.status` automáticamente. El cliente nunca escribe esos campos directo.

### `evidencias` (`v12`, `deleted_at` agregado en `v16`)
`id` (PK) · `activity_id` → `actividades` (cascade) · `company_id` → `companies` (cascade) · `uploaded_by` → `profiles` · `file_url` · `file_type` (`check in ('image','video')`) · `file_name` · `created_at` · `deleted_at` (nullable, soft delete — ver `actividades` §2). Archivos alojados en Supabase Storage (bucket `evidencias`), la tabla solo guarda la referencia. No existe hoy ninguna función de borrado de evidencias en la interfaz — la columna queda lista para cuando se construya esa capacidad, sin requerir otra migración.

---

## 5. Seguidores por canal — ⚠️ reconstruida por uso, no verificada línea por línea

Estas tablas/vistas **no existen en ningún `supabase_schema_vN.sql`** — se crearon directamente en el SQL Editor de Supabase en algún momento sin dejar registro versionado. La estructura de abajo se reconstruyó a partir de los `.select()`/`.insert()` reales que ya corren en producción (`js/shared/seguidores.js`, `js/shared/metasSeguidores.js`, `js/shared/kpis.js`), **no de una inspección directa del esquema**. Tratar como referencia de alta confianza pero no absoluta hasta confirmarla con un `\d+ nombre_tabla` en el SQL Editor.

### `social_channels`
`id` (PK) · `company_id` → `companies` · `name` · `icon` (emoji, texto corto).

### `follower_logs`
`id` (PK) · `company_id` → `companies` · `channel_id` → `social_channels` · `activity_id` → `actividades` (nullable) · `reported_by` → `profiles` · `before_count` · `after_count` · `delta` (calculada — no se inserta desde el cliente) · `note` (nullable) · `created_at`.

**RLS confirmada directamente (única tabla de este grupo con política verificada, no solo inferida por uso):**
- `follower_logs_select`: `super_admin` o `company_id = my_company_id()` (toda la empresa, cualquier rol).
- `follower_logs_insert` (`v17`): `super_admin`, `company_admin`, `director` (agregado en `v17` — antes causaba `new row violates row-level security policy` al reportar desde `directivo.html`, ya tenía el formulario en pantalla pero la política nunca lo permitió), y `collaborator` solo sobre actividades que tiene asignadas.

### `follower_totals` *(vista)*
Columnas usadas: `channel_id`, `channel_name`, `channel_icon`, `total_actual`, `company_id`. Muy probablemente el último `after_count` por canal desde `follower_logs`.

### `follower_delta_by_campaign` *(vista)*
Columnas usadas: `channel_id`, `campaign_id`, `delta_total`. Suma de `follower_logs.delta` agrupada por canal y campaña (vía `follower_logs.activity_id → actividades.campaign_id`).

### `follower_goals` (`v14` — sí versionada)
`id` (PK) · `company_id` → `companies` · `channel_id` → `social_channels` · `campaign_id` → `campaigns` (nullable) · `goal_total` (`check > 0`) · `goal_gain` (`check > 0`) · `created_by` → `profiles` · `created_at` · `unique(company_id, channel_id)` — una sola meta activa por canal por empresa.

### `follower_goals_progress` *(vista, `v14`)*
Une `follower_goals` + `social_channels` + `follower_totals` + suma de `follower_logs.delta`: `goal_id`, `company_id`, `channel_id`, `channel_name`, `channel_icon`, `goal_total`, `goal_gain`, `campaign_id`, `total_actual`, `gain_actual`, `pct_total`, `pct_gain`.

---

## 6. Gamificación (`v15`)

### `points_log`
`id` (PK) · `company_id` → `companies` · `user_id` → `profiles` · `action` (texto libre: `tarea_completada`, `completada_antes_fecha`, `avance_reportado`, `evidencia_subida`) · `points` (int) · `activity_id` → `actividades` (nullable) · `campaign_id` → `campaigns` (nullable) · `created_at`. Solo `select` para el cliente — **únicamente los triggers insertan**, nunca la aplicación directamente.

### `points_totals` / `points_by_campaign` *(vistas)*
Suman `points_log.points` por usuario (global y por campaña respectivamente), con `full_name` ya unido desde `profiles`.

**Triggers que alimentan `points_log`:**
| Trigger | Dispara en | Otorga |
|---|---|---|
| `award_tarea_completada()` | `actividades` pasa a `status='completada'` | +50 pts, y +20 pts si `fecha >= current_date` |
| `award_avance_reportado()` | `insert` en `activity_updates` | +5 pts por cada 10% de `progress_pct` |
| `award_evidencia_subida()` | `insert` en `evidencias` | +10 pts |

---

## 7. Colaboración y sistema

### `strategies` (`v6`)
`id` (PK) · `company_id` → `companies` · `created_by` → `profiles` · `title` · `content` · `created_at`. Solo lectura para `director`/`collaborator`; solo `company_admin`/`super_admin` publican.

### `notifications` (`v5`, disparadores en `v5`/`v9`)
`id` (PK) · `company_id` → `companies` · `recipient_id` → `profiles` · `message` · `read` (default `false`) · `created_at`. Se llena vía trigger cuando se asigna/reasigna una actividad, o cuando se reporta/edita un avance — nunca insertada manualmente desde el cliente.

### `audit_log` (`v3`, extendida en `v19`)
`id` (PK) · `actor_id` → `profiles` (nullable) · `company_id` → `companies` · `action` · `target_type` · `target_id` (texto) · `details` (jsonb) · `created_at`. Eventos cubiertos: empresa creada, invitación creada/cancelada, acceso revocado/restaurado, y desde `v19` **impersonación de `super_admin`** (`impersonacion_iniciada`) — vía la función `security definer` `log_impersonation_start(p_company_id)`, invocada por `empresa.js` cuando un `super_admin` carga el panel operativo de una empresa (`?company_id=`). Catálogo completo de eventos de auditoría, incluidos los todavía pendientes de implementar, en `CCEC-001A-AUDIT-EVENT-CATALOG.md`.

### `messages` (`v20`; idempotencia `v22`/`v23`; escritura solo servidor y `legacy_ai_suggestion` en `v26`)
`id` (PK) · `conversation_id` → `conversations` · `company_id` → `companies` · `direction` (`inbound`/`outbound`) · `sender_type` (`cliente`/`agente`/`ia`) · `sender_id` · `content` · `message_type` · `media_url` · `meta_message_id` (unique, `v23`) · `sent_at` · `legacy_ai_suggestion` (`v26`). **Desde `v26`, el navegador solo puede leer** (`messages_select`). Insertan únicamente `meta-webhook` (mensajes del cliente) y `meta-send-message` (respuestas, solo después de que Meta aceptó el envío), ambas con service role. Cualquier miembro con acceso puede seguir respondiendo desde la bandeja: lo que se bloqueó es escribir en el historial sin enviar a Meta. `legacy_ai_suggestion = true` marca las sugerencias de IA que antes de `v26` se guardaban aquí sin haberse enviado. No se borran, pero la bandeja no las muestra.

### `ai_responses` (`v26`)
`id` (PK) · `company_id` · `conversation_id` → `conversations` · `trigger_message_id` → `messages` · `source` · `mode_at_generation` · `draft` · `final_text` · `status` (`propuesta`/`aprobada`/`editada`/`descartada`/`enviada`/`bloqueada`/`fallida`/`escalada`/`legacy`) · `intent` · `confidence` · `needs_human` · `decision_reason` · `blocked_reason` · `retrieved` (jsonb) · `model` · `input_tokens` · `output_tokens` · `latency_ms` · `est_cost_usd` · `reviewed_by` → `profiles` · `reviewed_at` · `sent_message_id` → `messages` · `legacy_message_id` · `created_at`. Una fila por cada respuesta que genera la IA (`MPS-002-003` §5.2). Lectura: miembros de la empresa. Escritura: solo service role (`meta-webhook` crea la `propuesta`; `meta-send-message` la marca `aprobada` o `editada` al enviarla). Hay como máximo una sugerencia de webhook por mensaje del cliente (índice único parcial). ⚠️ **Dos FK hacia `messages`** (`trigger_message_id`, `sent_message_id`): un embed implícito falla en silencio. Hay que fijarlo (`messages!trigger_message_id(...)`) o consultar por separado, como hace `socialHub.js`. Publicada en Realtime.

### `ai_models` (`v28`)
`model_id` (PK) · `provider` (`anthropic`) · `tier` (`economico`/`avanzado`) · `price_input_per_mtok` · `price_output_per_mtok` · `reasoning_allowance` · `active` · `notes` · `updated_at`. Catálogo global y fuente de verdad de los precios: si el proveedor cambia una tarifa, se corrige la fila sin desplegar. Lectura y escritura: solo `super_admin`, porque las empresas no ven las tarifas. Precarga: `claude-haiku-5-5` y `claude-opus-5-5` (`ADR-023`).

### `ai_company_limits` (`v28`)
`company_id` (PK) · `daily_budget_usd` (default 1.00) · `monthly_budget_usd` (10.00) · `max_input_tokens` (3000) · `max_output_tokens` (400) · `max_gen_per_conversation_hour` (10) · `default_model_id` → `ai_models` · `advanced_model_id` · `allow_advanced` (false) · `timezone` (`America/Mexico_City`) · `suspended_at` · `suspended_reason` · `updated_by` · `updated_at`. Cada empresa tiene una fila: las que ya existían se cargaron con la migración y las nuevas la reciben por el trigger `companies_ai_limits_insert`. Los valores predeterminados son los `default` de las columnas. Lectura: `super_admin`, o `company_admin`/`director` de la empresa activa. Escritura: solo `super_admin`. Cada cambio va a `audit_log` (`ai_limites_cambiados`, `ai_suspendida`, `ai_reanudada`).

### `ai_usage` (`v28`)
`id` (PK) · `company_id` · `use_case` (`social_respuesta`/`playground`/`calendario`) · `model_id` → `ai_models` · `status` (`reservada`/`liquidada`/`fallida`/`liberada`) · `est_cost_usd` · `input_tokens` · `output_tokens` · `cost_usd` · `latency_ms` · `error_kind` · `ai_response_id` → `ai_responses` · `conversation_id` · `user_id` · `created_at` · `settled_at`. Registro contable, una fila por llamada al proveedor. Lo escriben solo las funciones `security definer`, ejecutables únicamente por `service_role`:
- `ai_reserve` toma un candado por empresa, compara lo gastado hoy y en el mes contra los límites, aplica el tope por usuario por hora y reserva el costo máximo.
- `ai_settle` calcula `cost_usd` con los tokens reales.
- Las reservas sin liquidar después de 10 minutos pasan a `liberada`.

Lectura: igual que `ai_company_limits`. Vistas `ai_usage_daily` y `ai_usage_status` (`security_invoker`) para el panel de consumo.

### `knowledge_entries` (`v31`)

Lo que la empresa le enseña a su asistente: `kind` (`negocio`, `horario`, `producto`, `servicio`, `promocion`, `faq`, `politica`), `title`, `body`, `status` (`borrador` / `publicado` / `archivado`), `valid_from` / `valid_until`, `deleted_at` (borrado lógico). Columnas generadas `texto_norm` (sin acentos, para trigramas) y `fts` (español). Lectura: admin y director de la empresa, y super_admin. Escritura: company_admin de la empresa y super_admin. Sin `delete`.

`match_knowledge(company_id, consulta, k)`: solo service role. Filtra empresa, `publicado`, sin borrar y vigente; ordena por texto completo (términos unidos con OR) más similitud por trigramas.

### `ai_assistants` (`v31`)

Una fila por empresa: `mode` (`manual` / `asistido` / `automatico`; las existentes quedaron en `asistido`, las nuevas nacen en `manual`), `min_confidence`, `max_auto_per_conversation_hour`, `handoff_message`, `auto_paused_at/by`, `knowledge_changed_at`, `last_playground_at`, `activated_by/at`. El navegador solo edita `min_confidence`, `max_auto_per_conversation_hour` y `handoff_message`. El modo y la pausa cambian con `ai_set_mode` y `ai_set_auto_pause`, que validan el rol y los requisitos y escriben en `audit_log`.

`conversations.ai_paused` / `ai_paused_reason` (`v31`): la IA no envía en esa conversación; se limpia al pasar a `resuelto`.

### Contenido Predictivo (`v52`, RFC-002)

`companies.city` / `state`: solo cambian con `set_company_location(company_id, city, state)` (company_admin de la empresa o super_admin).

`calendar_events`: fechas nacionales (`scope = 'nacional'`, visibles para todos) y locales (`scope = 'ciudad'`, obligan `city`, `state` y `source_url`; visibles para empresas de esa ciudad). `status` `confirmado` / `por_confirmar`. Escribe solo la función. `company_event_hidden (company_id, event_id)`: eventos que la empresa ocultó; escriben admin y director.

`content_features`: etiquetas (formato, tema, gancho, CTA, promo, precio, personas) por pieza; `source` `propia` / `red` / `externa`. Desde v82, única por `(company_id, source, channel, media_id)`; `meta_content_insights`, por `(company_id, channel, media_id)`. Las claves globales anteriores (`(source, channel, media_id)` y `(channel, media_id)`) se quitan en v83 y quedan como índices no únicos. Ver RFC-008. La empresa no lee las filas `red`. `trend_snapshots (trend_id, taken_on)`: foto diaria de cada tendencia externa.

`predictive_runs` (una por empresa y día: estado, pesos, componentes sin datos, `summary` con emergentes, alertas y score medio del top 5, costo) y `predictive_ideas` (rango, título, formato, red, subscores, score, confianza, probabilidades, razones, detalle, estado `nueva` / `descartada` / `publicar` / `publicada`, `activity_id`). Lectura: la empresa. Escritura: solo la Edge Function `predictivo`. `predictive_outcomes` y `predictive_model_params`: reservadas para la fase 2 (aprendizaje).

`v53` (medición, RFC-001 §16):
- **`predictive_runs`:** `kind` (`diario` / `calendario`), `horizon_days`, `period_start/end`, `step`, `progress`, estado `en_cola`. Una corrida diaria por empresa y día (índice parcial `where kind = 'diario'`).
- **`predictive_ideas`:** `fecha`, `hora`, `objetivo`, `recursos`, `score_intervalo`; `rank` llega a 62.
- **`actividades.predictive_idea_id`:** la idea de la que salió la actividad.
- **`predictive_outcomes`:**
  - `predicted_score` / `predicted_probs`: la predicción congelada al emparejar;
  - `media_id`, `published_at`, `similitud`, `match_method` (`auto` / `manual`), `candidatos` (sugerencias);
  - `estado`: `pendiente`, `sugerido`, `sin_coincidencia`, `no_publicada`, `confirmado`, `medido_48h` o `medido_7d`;
  - `indice_48h` / `indice_7d`, `precision_pct`, `hits` (Brier por métrica), `actual`;
  - una publicación solo se vincula a una idea.
- **`predictive_model_params`:** una versión nueva cuando cambia la validación retroactiva (`metrics.origen = 'retroactivo'`).
- **`predictive_settings`:** ajustes del calendario (admin/director).
- **`get_predictive_accuracy(company_id, days)`:** security invoker; precisión real, Brier, acierto direccional, pendientes y la última validación retroactiva.

**v61 (investigación de mercado para Campañas con IA):**
- **`campaign_research`**: una fila por investigación. `status` (`generando`, `lista`, `error`), `paso` / `total` (9: 8 secciones + resumen), `trabajando` (paso en curso, evita duplicados), `secciones` (jsonb `[{n, titulo, markdown, fuentes[], quitadas}]`), `resumen` (campañas del ranking para las sugerencias), `giro`, `ciudad`, `error`, `cost_usd`, `created_by`, `completed_at`. Lectura: company_admin de la empresa o super_admin; escritura solo de la función `campanas-ia`.

**v59 (Hashtag Opportunities, RFC-003 §8):**
- **`hashtag_metrics`** y **`hashtag_metrics_history`**: `p25_interacciones` (barrera de entrada a las destacadas), `mediana_recientes`; `hashtag_metrics.recientes_n`.
- **`hashtag_recommendations`**: grupo `micronicho`; `oportunidad`, `competencia` (Baja/Media/Alta/Muy alta, estimada), `engagement_reciente`, `etiqueta` (`rendimiento`, `emergente`, `acelerada`, `constante`, `saturado`, `sobreutilizado`), `prob_crecimiento`, `confianza`, `semanas_historia`.
- **`hashtag_growth_predictions`** (pk `tag, semana`): `prob`, `confianza`, `semanas`, `base_mediana`, `horizonte` (+30 días), `actual_mediana`, `crecio`, `resolved_at`. Dato público compartido; sin acceso desde el navegador.

**v58 (giro "Otro" con categoría escrita):**
- **`companies.industry_other`** (2–60 caracteres): la categoría que escribe el negocio cuando `industry = 'otro'` (p. ej. "Veterinaria"). Se borra al elegir otro giro.
- **`set_company_industry(company_id, industry, other default null)`**: reemplaza la versión de 2 parámetros; con `otro` exige el texto. Mismos permisos (company_admin de la empresa o super_admin).
- **`hashtag_runs.industry_other`**: categoría con que se calculó; si cambia, el recálculo manual no espera 6 horas.
- La IA (hashtags, Contenido Predictivo, versiones adaptadas de Inspiración) usa el texto como giro. Con `otro` no hay comparación con la red ni aprendizaje por industria: cada negocio escribe algo distinto.

**v57 (motor inteligente de hashtags, RFC-003 §7):**
- `companies.industry` admite `bar` y `hotel`.
- **`hashtag_metrics.coocurrentes`** (jsonb): `[{tag, n, interacciones}]`, otros hashtags en las publicaciones destacadas.
- **`hashtag_metrics_history`** (pk `tag, semana`): `top_n`, `mediana_interacciones`, `recientes_7d`, `nuevas_24h`. Base del crecimiento semana a semana.
- **`hashtag_industry_performance`** (pk `industry, tag`): `empresas` (≥ 3), `publicaciones`, `indice`. Sin acceso desde el navegador; nunca guarda qué negocios.
- **`hashtag_recommendations`**: `grupo` (`industria`, `complementarios`, `tendencias`, `estacionales`, `geograficos`, `emergentes`), `compatibilidad`, `crecimiento`, `nivel_tendencia`, `viral_n`; `capa` deja de ser obligatoria.

**v56:** `trend_sources_limite` permite 20 fuentes por empresa (antes 8), de ellas máximo 5 `youtube_busqueda`.

**v55 (hashtags recomendados, RFC-003):**
- **`hashtag_metrics`** (pk `tag`): `top_n`, `mediana_interacciones`, `p75_interacciones`, `recientes_7d`, `nuevas_24h`, `reels_pct`, `error`, `measured_at`. Dato público del hashtag, compartido entre empresas; lectura para cualquier usuario autenticado, escritura solo de la función.
- **`hashtag_queries`**: `ig_user_id`, `tag`, `queried_at`. Lleva la cuenta del límite de Meta (30 hashtags distintos por cuenta en 7 días). Sin acceso desde el navegador.
- **`hashtag_recommendations`** (pk `company_id, tag`): `capa`, `motivo`, `relevancia`, `popularidad`, `tendencia`, `geo`, `aprendizaje`, `score`, `categoria`, `medido`, `evidencia`. Se reemplaza completa en cada cálculo.
- **`hashtag_runs`**: `trigger`, giro y ciudad usados, `propuestas`, `medidos`, `usados_semana`, `cost_usd`, `aviso` (p. ej. pendiente de aprobación de Meta) y `error`.
- **Cron:** `hashtags-semanal` (lunes 13:00–18:00 UTC, cada hora).

**v54 (calendario predictivo, RFC-001 fase B):**
- **`predictive_claim_run()`:** security definer, solo `service_role`. Toma la corrida de calendario más antigua en `en_cola` o `generando` cuyo candado venció, la pasa a `generando` y pone `progress.lock_until = now() + 3 min`. El worker renueva el candado mientras avanza y lo suelta al terminar su turno.
- **`predictive_runs.progress`** (calendario): `por_dia`, `trigger` (`manual` / `cron`), `bloque`, `pool` (candidatas por bloque de 7 días, con su cuota y experimento), `costo`, `errores`, `intentos`. `step`: `candidatos` → `asignar` → `detalle` → `lista`.
- **`predictive_runs.summary`** (calendario): `tipo`, `senal`, `por_dia`, `piezas`, `dias`, `experimentos`, `objetivos`, `faltantes`.
- **Cron:** `predictivo-worker` (cada minuto, solo si hay cola) y `predictivo-semanal` (domingo 12:00 UTC).

**v63 (fechas por tema en "Próximas fechas"):**
- **`company_topic_events`:** fechas que la IA encontró con búsqueda web para un tema libre de la empresa (próximos 60 días): `topic`, `title`, `kind`, `starts_on`/`ends_on`, `source_url` (obligatoria, salió de la búsqueda), `status`, `reason` (por qué aplica), `alcance` (mundial/nacional/local), `relevancia` (alta/media), `hidden_at`/`hidden_by`. Única por empresa + título + fecha. Lectura: la propia empresa y super_admin; solo la función `predictivo` (acción `buscar_tema`) escribe.
- **`company_topic_searches`:** bitácora de búsquedas (límite de 10 al día por empresa y caché de 24 h por tema). Solo service role.
- **`hide_topic_event(p_id)`:** security definer; "Ocultar" para admin o director de la empresa (o super_admin).

**v64 (fechas automáticas por giro):**
- **`event_industry_relevance`** (`event_id`, `giro`) → `relevancia` (alta/media/baja) y `reason`. La IA califica cada fecha de `calendar_events` una sola vez por giro (clave: giro del catálogo u `otro:<texto>`), en la corrida diaria de `predictivo`; se reutiliza para todas las empresas del giro. Solo service role. `predictive_runs.summary.alertas[]` ahora trae `relevancia` y `por_que`.

**v66 (hora de las fechas por tema):** `company_topic_events.starts_time` (hora local de la empresa, ya convertida según su estado), `source_time_zone` (zona de la fuente) y `hora_revisada` (ya se buscó; las anteriores se revisan una vez con la acción `completar_horas`).

**v65 (Contenido IA, `docs/MODULO-CONTENIDO-IA.md`):**
- **`content_folders`:** carpetas anidables (`parent_id`); nombre único por empresa y carpeta padre. Crean: admin, director y collaborator. Editan y borran: el autor, admin y director. Al borrar, las subcarpetas se borran en cascada y los activos quedan sin carpeta.
- **`content_assets`:** archivos subidos (`kind` imagen/video/audio/pdf/plantilla con `storage_path` en el bucket `contenido-ia`, `<company_id>/<uuid>.<ext>`) y textos generados (`kind` texto, `body` jsonb). `tags[]`, `campaign_id` (→ `campaigns`), `folder_id`, `current_version`, `ai_summary` (solo lo escribe la función), `generation_id`, `fts` (título, descripción y tags, español sin acentos). Papelera = `deleted_at` con un UPDATE normal: la política de SELECT **no** filtra `deleted_at` (lección de v16/v18). UPDATE limitado a columnas (sin `ai_summary`).
- **`content_asset_versions`:** historial por activo (`version`, `storage_path` o `body`, `note`). Restaurar crea una versión nueva.
- **`brand_profiles`:** contexto de marca, una fila por empresa (descripción, público, tono, `tone_words`, `avoid`, `palette` jsonb, `fonts`, `goals`, `languages`; desde v73 también `website`, `personality`, `brand_values[]`, `keywords[]`, `differentiators[]`). Editan: admin y director. Productos y servicios **no** van aquí: salen de `knowledge_entries`.
- **`brand_analyses`** (v73): cada "✨ Analizar marca" (`generando` → `lista` | `error`), con `propuesta` jsonb `{campo: {valor, fuente, por_que, url}}`, `fuentes` verificadas, `insumos` (qué se pudo leer) y `costo_usd`. Escribe solo la Edge Function `inteligencia`; leen el admin y el director de la empresa.
- **`promo_schedules`** (v78): promociones programadas (`send_at`, `message`, `filters` con red, etiqueta, prueba y adjuntos; `programada` → `enviando` → `terminada` | `cancelada` | `error`, motivo en `detail`, envío en `broadcast_id`). Escribe solo la Edge Function `promociones`; leen el admin y el director. Cron `promociones-programadas` cada minuto. Desde v79 puede ser diaria (`repeat_daily`, `timezone`, `ends_at`, `sent_total`; `promo_broadcasts.schedule_id` evita repetir personas) y pausarse (`paused_at`).
- **v77 (RFC-006, 🧠 Inteligencia)**, todas escritas solo por la Edge Function `inteligencia` y leídas por el admin y el director de la empresa:
  - `company_brain`: memoria, Growth Score y Brand Score.
  - `growth_scores`: historial diario.
  - `growth_plans` + `growth_tasks`: planes del Asesor. Al aceptar una tarea se crea la actividad (`actividad_id`).
  - `growth_questions`: preguntas al Asesor.
  - `brand_audits`: informe, `brand_score` y `score_detalle`.
  - `competitors`: máximo 10, de Instagram.
  - `positioning_reports`: métricas reales e informe.
  - `industry_benchmark(giro)`: agregado anónimo; solo service role y con 5 empresas o más con términos de comunidad.
  - Crons `inteligencia-diario` e `inteligencia-semanal`.
- **`content_generations`:** historial de acciones y del constructor (`action`, `inputs`, `output`, `status`, `ai_usage_id`). Solo la función inserta; el cliente solo puede cambiar `campaign_id`.
- **`content_agent_threads` / `content_agent_messages`:** chat del agente. La función crea los hilos y escribe los mensajes (con `tools_used` y los borradores propuestos); el cliente puede renombrar o borrar sus hilos.
- **`content_storage_usage()`:** bytes usados por la empresa (activos vigentes y versiones anteriores).
- **Bucket `contenido-ia`:** privado, 50 MB por archivo. Lee la empresa; suben admin, director y collaborator; borran admin, director o el dueño del archivo.
- **`ai_usage.use_case`** agrega `contenido_ia`.

**v67 (Motor de Oportunidades IA, `docs/RFC-004-MOTOR-OPORTUNIDADES-IA.md` §9):**
- **`opportunities`** (aggregate root): una por empresa y `event_key` (`cal:<id>`, `tema:<id>` o `grupo:<texto>|<fecha>`), con origen en `calendar_events` o `company_topic_events`. Lleva categoría (8), tipo, fechas, alcance, estado (10, máquina en `_shared/ai/oportunidades.ts`), `score` y `score_id` (último cálculo), campaña afín y disparador.
- **`opportunity_scores`:** cada cálculo, con `factors` jsonb (valor, peso, aporte y evidencia), `reasons`, `missing` (factores sin datos) y versión de la fórmula.
- **`opportunity_formulas`:** pesos configurables, globales (`company_id` null) o por empresa. Una sola activa por ámbito; los ajustes entran como `propuesta` y los aprueba una persona (ADR-015). La v1 global se siembra en la migración.
- **`opportunity_analyses`**, **`opportunity_proposals`** (formato facebook, instagram, story, reel o imagen_ia; versión, contenido, estado y ligas a `content_generations` y `actividades`), **`proposal_assets`**, **`opportunity_recommendations`** (top 3 por día), **`media_analyses`** (análisis visual estructurado por versión del activo) y **`generation_outcomes`** (resultado real de un prompt).
- **`opportunity_jobs`:** cola de eventos de dominio con los 8 disparadores. Un índice único parcial deja un solo trabajo vivo por empresa y clave. Solo service role.
- Columnas nuevas:
  - `content_assets.purpose` (`material` o `inspiracion`; el cliente puede actualizarla);
  - `content_generations.opportunity_id`;
  - `content_generations.fts` (generada, con índice GIN).
- RLS: todas las tablas nuevas las lee la empresa y las escribe solo la función. Probado como `authenticated`.

**v68 (Motor de Oportunidades IA, fases 3–12, RFC-004 §10–§19):**
- **`opportunity_settings`:** `ventana_dias` (7–30, 15 por omisión) y `auto_generar` (false). La empresa los lee; los escriben admin y director.
- **`opportunity_enqueue(company, kind, ref, payload)`** (security definer, solo service role): inserta en `opportunity_jobs` con *debounce* y `on conflict do nothing`. Nunca lanza error.
- **Disparadores:**
  - `opp_calendar_event` (`calendar_events` insert → empresas activas afectadas);
  - `opp_topic_event`;
  - `opp_campaign` (insert, o update de nombre, objetivo, fechas o estado);
  - `opp_inspiracion` (`content_assets` con `purpose = 'inspiracion'`);
  - `opp_publicado` (`meta_content_insights` insert).
- **`opportunity_claim_jobs(limit)`** (solo service role): toma trabajos con `skip locked` y libera los colgados.
- **`get_opportunity_metrics(company)`:** estados, cola, propuestas, costo de IA de 30 días y fórmula activa o sugerida.
- **`ai_usage.use_case`** agrega `oportunidades`.
- **Crons:** `oportunidades-worker` (cada minuto, solo si hay trabajo), `oportunidades-diario` (12:15 UTC) y `oportunidades-aprender` (lunes 13:00 UTC).

**v69 (Imágenes y videos con IA, fal.ai — RFC-005):**
- **`content_assets.purpose`** agrega `marca` (Biblioteca de marca: se reproduce fiel).
- **`media_quotas`** (empresa, `imagenes_mes` 60, `videos_mes` 10): la empresa la lee; solo el super admin la escribe.
- **`media_usage`** (empresa, periodo = primer día del mes en hora del centro, tipo, usados): la empresa la lee.
- **`media_generations`:** tipo, modelo, prompt, tamaño, duración, referencias, `fuente_id`, propuesta y oportunidad, estado (`en_cola → procesando → lista | error`), `fal_request_id` único, `asset_id`, periodo y `cuota_devuelta`. La empresa la lee; solo las funciones la escriben. Está en Realtime.
- **Funciones:**
  - `consumir_cuota_media(company, tipo)` (solo service role; atómica, no pasa del límite);
  - `devolver_cuota_media(generation)` (solo service role; una sola vez);
  - `get_cuota_media(company)` (lo que queda del mes);
  - `media_periodo_actual()`.
- Probado como `authenticated` (10/10).

**v70 (sobre v69):**
- `media_generations.costo_usd` y `guion` (jsonb).
- `media_generations.tipo` agrega `animacion` (video por plantilla), que exige guion.
- `ai_usage.use_case` agrega `video_animado`.
- **Cron `media-barrido`** (cada 5 min, solo si hay trabajos de fal pendientes por más de 3 min). Llama a `media-webhook` con `x-cron-secret`.

---

## 8. Nota sobre la numeración de archivos (v1, v11)

No hay archivos perdidos. `v2`–`v13` se agregaron todos juntos en el primer commit de este repositorio — es decir, ya existían como archivos sueltos en el proyecto antes de tener control de versiones. `v1` corresponde a la tabla `actividades` original (anterior a la convención de versionado). `v11` nunca se usó — un salto en la numeración manual del historial previo a Git, confirmado revisando `git log --diff-filter=A` sobre los archivos `supabase_schema_v*.sql`.

## 9. Pendiente para cerrar el hueco de documentación

Generar (con tu aprobación, en una sesión donde tengas el SQL Editor a mano) un `supabase_schema_v16.sql` **puramente descriptivo** — sin `create table`, solo comentarios — que capture la definición exacta y verificada de `social_channels`, `follower_logs`, `follower_totals` y `follower_delta_by_campaign`, para que este documento deje de depender de inferencia por uso.
