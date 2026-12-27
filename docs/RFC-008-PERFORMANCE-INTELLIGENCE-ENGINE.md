# RFC-008 — Performance Intelligence Engine (aprendizaje del rendimiento de contenido)

> Fecha: 2026-12-23. Estado: **Fase 0: v82 aplicada en producción el 2026-12-26 a las 22:10 UTC (con autorización del PO). Funciones sin desplegar; v83 sin aplicar.** Fases 1 a 6 diseñadas, sin construir.
> Pedido del PO: que MAHP aprenda del rendimiento histórico de historias, publicaciones y Reels de cada empresa para detectar patrones y recomendar contenido, sin inventar datos y sin afirmar causalidad.

---

## 1. Decisiones del PO (2026-12-23)

| # | Tema | Decisión |
|---|---|---|
| 1 | Unificación | Una sola capa central de cálculo de rendimiento. Contenido maestro, Inteligencia y Predictivo leen sus resultados; no se mantienen fórmulas duplicadas. |
| 2 | Mediciones | 24 h, 48 h, 7 días, 30 días y medición final de historias, con ventanas de tolerancia (§4). Si Meta no da el dato, queda vacío; nunca se inventa. |
| 3 | Comparaciones | P25, P50, P75 y P90. Menos de 5 piezas: «información insuficiente». Se conservan la clasificación preliminar y los niveles de evidencia (§5). |
| 4 | Normalización | Denominador principal: seguidores al momento de publicar. Se guardan métricas relativas y absolutas. |
| 5 | Promocionadas | Al inicio, la empresa marca a mano si una pieza fue promocionada. Pagadas y orgánicas se analizan por separado. |
| 6 | IA | Patrones observados, hipótesis de IA y recomendaciones van separados. Los cálculos se hacen con SQL y TypeScript. La IA solo cuando aporta valor analítico. Recomendaciones primero bajo pedido; después, frecuencia semanal configurable. |
| 7 | Análisis visual | Queda en la arquitectura futura; no se implementa todavía. |
| 8 | Permisos | Perfil y recomendaciones visibles para administradores, directores y colaboradores con permiso de marketing autorizado. **Ese permiso no existe todavía en MAHP** (pendiente de diseño, §8). |

## 2. Estado de partida (auditoría)

- `meta-insights` (pg_cron diario 09:15 UTC; historias cada 2 h; webhook `story_insights` al expirar) llena `meta_content_insights` (una fila por pieza; las cifras se sobrescriben) y `content_metric_snapshots` (foto por corrida desde v40, solo si cambió y solo de los últimos 90 días).
- Meta entrega el **acumulado** de cada pieza, no su evolución: las cifras a 24 h, 48 h, 7 días y 30 días solo existen si MAHP las captura en su momento.
- Hoy hay tres cálculos distintos: `indiceContenido.js` / `_shared/ai/contenido.ts` (percentiles), `_shared/ai/cerebro.ts` (medianas de interacciones absolutas) y el índice de `predictivo` (48 h y 7 días).
- Producción (consulta de solo lectura, 2026-12-23): ~290 piezas de 2 empresas, fotos desde el 30 de noviembre, seguidores diarios desde el 21 de noviembre al 4 de diciembre según la empresa; la empresa 3 tiene seguidores pero 0 piezas. 0 filas con empresa equivocada.

## 3. Fase 0 — aislamiento por empresa

### 3.1 Problema

`meta_content_insights` era única por `(channel, media_id)` y `content_features` por `(source, channel, media_id)`. Si una página pasara de la empresa A a la B, el siguiente `upsert` de B le **reasignaría** a B las filas de A: A perdería su historial y B heredaría cifras, historias archivadas y etiquetas de A. La simulación de §3.4 lo reproduce con el código anterior.

Revisión de todas las claves únicas (v2–v79): solo esas dos pueden reasignar datos entre empresas. `company_meta_pages (channel, page_id)` es correcta (una página pertenece a una empresa a la vez); `inspiration_items` es una caché de red con `source_company`; `messages.meta_message_id` usa identificadores globales de Meta y es de otro módulo; las tablas de hashtags e industria son agregados globales por diseño.

### 3.2 Cambios

| Archivo | Cambio |
|---|---|
| `supabase_schema_v82.sql` | Paso A, solo agrega. Verifica que no haya repetidos con la clave nueva (si los hay, se detiene sin cambiar nada) y agrega `UNIQUE (company_id, channel, media_id)` y `UNIQUE (company_id, source, channel, media_id)`. Conserva las claves viejas. |
| `supabase_schema_v82_revertir.sql` | Quita las claves nuevas. Se detiene si v83 está aplicada. |
| `supabase_schema_v83.sql` | Paso B. Exige v82. Quita las claves globales viejas y deja índices **no únicos** sobre las mismas columnas. |
| `supabase_schema_v83_revertir.sql` | Vuelve a crear las claves viejas. Si alguna pieza o etiqueta está en más de una empresa, se detiene, lista hasta 20 casos (solo red e identificador) y no borra nada. |
| `supabase/functions/meta-insights/index.ts` | Los dos `upsert` usan `onConflict: 'company_id,channel,media_id'`; `cifrasPrevias` y `archivarHistorias` (lectura y escritura) filtran por `company_id`. |
| `supabase/functions/predictivo/index.ts` | Los tres `upsert` de etiquetas usan `onConflict: 'company_id,source,channel,media_id'`; el índice interno «ya etiquetada» incluye la empresa y la lectura de `content_features` trae `company_id`. |

Ninguna migración inserta, modifica ni borra filas. RLS y permisos no cambian.

### 3.3 Orden de aplicación (cuando el PO lo autorice)

1. Consulta de solo lectura previa (§3.5), con autorización.
2. Aplicar v82. El código actual sigue funcionando: su `onConflict` usa la clave vieja, que se conserva.
3. Desplegar `meta-insights` y `predictivo`.
4. Uno o dos días de corridas sin errores.
5. Aplicar v83.
6. Repetir la consulta de §3.5 y comparar conteos por empresa.

Mientras conviven las dos claves (entre 2 y 5), una pieza que llegue a otra empresa hace **fallar** el guardado en vez de reasignarla.

Reversión: antes de v83, volver a desplegar la versión anterior de las funciones y ejecutar `v82_revertir`. Después de v83: `v83_revertir`, luego volver a desplegar la versión anterior y `v82_revertir`.

### 3.4 Pruebas (2026-12-23, solo local)

**PGlite** (tablas con columnas, claves, RLS y permisos iguales a producción): 33 de 33 correctas. Cubren: v82 y v83 idempotentes; v82 no cambia filas; convivencia de código viejo y nuevo; pieza de otra empresa falla sin reasignar; después de v83 cada empresa conserva sus cifras y etiquetas; reversiones idempotentes; `v82_revertir` se detiene con v83 aplicada; `v83_revertir` se detiene y lista repetidos sin borrar; verificación previa de v82 con repetidos; v83 sin v82 se detiene; RLS: cada empresa ve solo lo suyo, no ve etiquetas de la red y no puede escribir.

**Deno** (las funciones reales con PostgREST, Graph API, CDN y Anthropic simulados; escenario: la página de la empresa 2 pasó a la empresa 1):

| Escenario | Código anterior | Código nuevo |
|---|---|---|
| Sincronización diaria | Las filas de la empresa 2 pasan a la 1; la 1 hereda cifras finales e imagen archivada de la 2 | La empresa 2 intacta; la 1 con filas, cifras e imagen propias |
| Historias (cada 2 h) | La historia de la empresa 2 pasa a la 1 | Separadas |
| Etiquetado (`predictivo`) | La pieza de la empresa 1 nunca se etiqueta (cuenta la etiqueta de la 2) | Se etiqueta para la 1; la etiqueta de la 2 intacta |
| Llamadas sin empresa a las dos tablas | 3 y 1 | 0 |

Revisión de tipos (`deno check`) de ambas funciones: sin errores.

### 3.5 Registro de aplicación

| Fecha (UTC) | Paso | Resultado |
|---|---|---|
| 2026-12-23 | Consulta de solo lectura `fase0_conteos.sql` | 0 repetidos con las claves nuevas, 0 piezas o etiquetas en varias empresas, 0 piezas de páginas ajenas |
| 2026-12-26 22:10 | Conteos previos, misma consulta | Empresa 1: 177 piezas; empresa 2: 163. Repetidos y compartidos en 0 |
| 2026-12-26 22:10 | **v82 aplicada** (archivo del commit `af669d6`, SHA-256 `c4d242e1…427c44`) | Sin errores. Cada tabla con su clave global y su clave por empresa |
| 2026-12-26 22:11 | Conteos posteriores y verificación de RLS y permisos (solo lectura) | Piezas y etiquetas por empresa idénticas a las previas; RLS activo con las mismas políticas; `authenticated` solo lectura, `service_role` escritura |
| 2026-12-27 00:55 | **`meta-insights` desplegada** (versión 15, commit `bdcf250`, mismo código de funciones que `af669d6`) | Activa, sin verificación JWT como antes; el código descargado de producción es idéntico; sin credenciales responde 401 |
| 2026-12-27 00:56 | **`predictivo` desplegada** (versión 16) | Activa; `index.ts` y sus 9 archivos compartidos idénticos a `af669d6`; sin credenciales responde 401 |
| 2026-12-27 01:05 | Primera corrida de etiquetado tras el despliegue | HTTP 200, `etiquetadas: 197, copiadas: 26, lotes: 6`, igual que las corridas previas; 0 piezas o etiquetas en varias empresas; 0 piezas propias de 120 días sin etiqueta |
| — | v83 | Pendiente (después del despliegue y 1–2 días de corridas sin errores) |

Observación previa a v82, sin cambios: el rol `anon` tiene permiso SELECT sobre `meta_content_insights` (v29 solo le quitó insert, update y delete), pero RLS no tiene política para `anon`, así que no ve filas. `content_features` no da ningún permiso a `anon`.

### 3.6 Consulta de producción usada

Solo lectura; devuelve conteos por `company_id`, sin textos, cifras, imágenes ni enlaces. El SQL exacto se entrega al PO antes de ejecutarlo.

## 4. Mediciones (Fase 1, diseño)

Tabla `content_metric_checkpoints (company_id, channel, media_id, format_group, checkpoint, captured_at, age_hours, metrics, followers, exact, source)`, única por `(company_id, channel, media_id, checkpoint)`.

| Punto | Ventana de tolerancia |
|---|---|
| 24 h | 20–30 h |
| 48 h | 44–54 h |
| 7 días | 6,5–7,5 días |
| 30 días | 29–31 días |
| Final de historia | Webhook `story_insights` o última captura antes de expirar |

Captura dirigida cada hora: solo las piezas que entran en una ventana. Las fotos de v40 sirven como relleno aproximado (`exact = false`). Fuera de la ventana el punto queda vacío. Marca manual de promocionada en `meta_content_insights.is_promoted`.

## 5. Comparación (Fase 2, diseño)

- Grupo: misma empresa, red, formato (`historia`, `reel`, `publicacion`), punto de medición y tipo (orgánica o promocionada).
- Ventana: últimas 30 piezas del grupo o últimos 180 días, lo que dé más piezas.
- Indicadores: alcance ÷ seguidores al publicar, reproducciones ÷ seguidores, interacciones ÷ alcance, compartidos ÷ alcance, guardados ÷ alcance, respuestas ÷ alcance (historias). Denominador vacío o cero: resultado vacío.
- Percentil de rango medio. Bandas: < P25 inferior al habitual; P25–P75 habitual (rango intercuartil); P75–P90 superior; ≥ P90 extraordinario (10 % más alto).
- Muestra: < 5 insuficiente (sin clasificar); 5–9 preliminar (sin «extraordinario»); 10–19 evidencia media; ≥ 20 evidencia alta.
- Promedio y promedio recortado al 10 % como referencia, sin decidir la banda.

## 6. Perfil, recomendaciones y costos (Fases 3 a 6, resumen)

- Características por código (formato, duración, día, hora, texto, hashtags, pregunta, CTA, temporada, campaña) y por Haiku (tema, gancho, CTA, promoción), ampliando `content_features`.
- Patrón observado: ≥ 5 piezas y límite inferior del intervalo de Wilson al 90 % por encima del 50 %. Hipótesis de la IA en tabla aparte, citando los patrones.
- Recomendaciones: candidatos y confianza los calcula el código; Opus redacta; el código rechaza cifras que no estén en los datos y lenguaje causal.
- Costo estimado de IA: menos de 0,40 USD por empresa al mes.

## 7. Fases

| Fase | Contenido | IA |
|---|---|---|
| 0 | Aislamiento por empresa (este documento, §3) | No |
| 1 | Checkpoints, seguidores al publicar, marca de promocionada | No |
| 2 | Referencias, bandas y capa central; Contenido maestro, Inteligencia y Predictivo la leen | No |
| 3 | Características | Haiku |
| 4 | Perfil: patrones observados e hipótesis | Opus, bajo pedido |
| 5 | Recomendaciones bajo pedido; luego semanal configurable | Opus |
| 6 | Medir si las recomendaciones aciertan | No |

## 8. Pendientes

- **Etiquetado repetido cada hora (problema previo a la Fase 0).** `predictivo` lee las etiquetas existentes en una sola consulta y PostgREST devuelve como máximo 1000 filas; con 1259 etiquetas, unas 259 parecen faltar y se vuelven a etiquetar con Haiku cada hora (≈195 por corrida, 6 lotes, el máximo). Las filas se sobrescriben igual, sin daño a los datos, pero gasta IA y deja sin turno a 10 tendencias sin etiquetar. Corrección propuesta: leer por empresa o paginar. Fuera del alcance de la Fase 0.
- **Primera sincronización real de `meta-insights` tras el despliegue**: historias a las 02:40 UTC y diaria a las 09:15 UTC del 2026-12-27; revisar sus respuestas.

- Permiso de marketing para colaboradores: no existe; hay que decidir si es una casilla por persona o áreas.
- Empresa 3 sin piezas: revisar sus permisos de Meta.
- Revisión de app de Meta: los datos dependen de `instagram_manage_insights` y `read_insights`.
