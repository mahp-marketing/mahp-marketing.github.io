# Contenido maestro — Content Intelligence Hub

> Entregable §13 de la especificación "MAHP — Content Intelligence &
> Inspiration Hub". Módulo de Social AI Hub (pestaña **Redes sociales**).
> Versiones: v40 (fases 1 y 2) y v41 (cierre de brechas, fase 2.5).
> Fase 3 (Biblioteca de inspiración MAHP compartida) **pendiente**.

## 1. Arquitectura implementada

```
Meta Graph API ──► meta-insights (Edge Function, pg_cron diario + cada 2 h)
                     │  meta_content_insights   (pieza + cifras actuales)
                     │  content_metric_snapshots (historial, solo si cambian)
                     │  bucket historias         (copia de imagen de historias)
Meta webhook ─────► meta-webhook  (story_insights → cifras finales de historias)

Navegador (empresa.html / directivo.html → Redes sociales)
  metaInsights.js ── botón 🏆 Contenido maestro ──► contenidoMaestro.js
                                                     indiceContenido.js (índice)
                     lectura directa con RLS ◄──────┘
                     escrituras simples con RLS (categorías, etiquetas, estado, notas, ajustes)
                     contenido-maestro (Edge Function): guardar · analizar (Claude) · quitar
```

- **Sin servicios nuevos.** Reutiliza Supabase (Postgres + RLS + Storage + Edge Functions + pg_cron), el motor de IA (`_shared/ai`, presupuesto `ai_reserve`/`ai_settle`) y la sincronización de Meta existente.
- **El índice se calcula en el navegador** a partir de los datos de la empresa. La Edge Function usa la misma fórmula para preparar el análisis de IA. Hay dos copias de la fórmula, y `contenido_test.ts` comprueba que coincidan.

## 2. Componentes creados o modificados

| Archivo | Qué |
|---|---|
| `js/shared/contenidoMaestro.js` (nuevo) | Escritorio con estas partes: secciones de destacados, biblioteca, índice, detalle (comparación, historial, notas, análisis) y acciones por tarjeta. |
| `js/shared/indiceContenido.js` (nuevo) | Fórmula del índice (navegador). |
| `js/shared/metaInsights.js` | Botón "Contenido maestro", cambio de vista y archivo de historias en la tabla. |
| `supabase/functions/contenido-maestro/` (nuevo) | Acciones `guardar` (copia la imagen y fija las cifras), `analizar` (Claude) y `quitar` (borra el elemento y su imagen). |
| `supabase/functions/_shared/ai/contenido.ts` (nuevo) | Fórmula del índice, datos para la IA, esquema, instrucciones y validación de cifras. |
| `supabase/functions/meta-insights/` | Historias cada 2 h, historial de cifras, tiempo de reproducción de reels, sincronización incremental, originales eliminados y token vencido. |
| `supabase/functions/meta-webhook/` | `story_insights`: cifras finales de historias, aislado del flujo de mensajes. |
| `assets/styles.css` | Clases `cm-*`. |
| `js/shared/consumoIA.js` | Etiqueta del uso "Contenido maestro". |

## 3. Base de datos y migraciones

| Migración | Cambios |
|---|---|
| v39 | `meta_content_insights.archived_path`, bucket `historias`, cron `meta-historias` (cada 2 h). |
| v40 | `content_metric_snapshots`, `content_hub_settings`, `content_library_categories` (+ `content_library_seed()`), `content_library`, bucket `contenido`, use_case `contenido`. |
| v41 | Cambios en tablas existentes:<br>• `meta_content_insights`: `original_status`, `metrics_updated_at`, `metrics_final`.<br>• `content_library`: `original_status`, `ai_analysis_by`.<br>Además: `content_library_notes` (notas con autor y fecha) y triggers de `audit_log`. |

Entidades de §9 y dónde viven:

| Entidad (§9) | Dónde vive |
|---|---|
| Contenido social | `meta_content_insights` |
| Estadísticas históricas | `content_metric_snapshots` |
| Biblioteca | `content_library` |
| Categorías | `content_library_categories` |
| Etiquetas | `content_library.tags` (texto[]) |
| Anotaciones | `content_library_notes` |
| Análisis de IA | `content_library.ai_analysis` |
| Consentimiento | **fase 3** |

## 4. Políticas RLS y autorización

| Tabla / recurso | Leer | Escribir |
|---|---|---|
| `meta_content_insights`, `content_metric_snapshots` | miembros de la empresa, super_admin | solo service role (Edge Functions) |
| `content_library` | miembros de la empresa | crear: solo la función. Editar categoría, etiquetas, campaña y estado (permiso por columna): admin y director. Borrar: admin y director. `ai_analysis`: solo la función. |
| `content_library_notes` | miembros de la empresa | admin y director, en un elemento de su empresa y a su nombre; borra el autor, el admin o el director. |
| `content_library_categories` | miembros | admin y director |
| `content_hub_settings` | miembros | solo company_admin y super_admin |
| buckets `historias` y `contenido` | carpeta de la propia empresa | solo service role |
| `company_meta_pages` (tokens Meta) | nadie desde el navegador (RLS sin políticas) | service role |

Las Edge Functions validan la sesión, el rol y la empresa antes de usar el service role. Cada consulta del service role filtra por `company_id`.

**Registro de acciones (`audit_log`):** `contenido_guardado`, `contenido_quitado`, `contenido_editado`, `contenido_analizado`, `contenido_nota`, `contenido_nota_borrada` y `contenido_indice_cambiado`.

## 5. Índice de rendimiento (fórmula)

1. Cada pieza se compara solo con su grupo: misma red y mismo formato (historia, reel o publicación) de los últimos 90 días.
2. Al grupo solo entran piezas maduras: historias de 24 h o más; publicaciones y reels de al menos `min_age_hours` (48 por defecto).
3. Por cada métrica con peso se calcula el percentil: (piezas debajo + ½ de las iguales) ÷ n × 100. Solo cuentan las piezas que tienen esa métrica; una métrica no disponible no cuenta como cero.
4. Índice = promedio ponderado de los percentiles. Si a la pieza le falta una métrica, su peso se reparte entre las demás.
5. Destacado = índice ≥ `threshold` (80) y grupo de al menos 5 piezas.

Pesos por defecto:
- publicaciones y reels: reproducciones 25, alcance 15, interacciones 15, tasa de interacción 15, compartidos 15, guardados 15;
- historias: reproducciones 30, alcance 20, respuestas 20, compartidos 15, tasa 15.

Tasa = interacciones ÷ alcance. El admin puede cambiar los pesos, el umbral y la edad mínima.

## 6. Integración con Meta

- **Formatos:** `media_type` = `STORY`, `REELS`, `IMAGE`, `CAROUSEL_ALBUM`, `VIDEO`; en Facebook, `status_type`.
- **Métricas por formato** (solo las que Meta da oficialmente):

  | Formato | Métricas |
  |---|---|
  | Publicaciones y carruseles | views, reach, saved, shares, total_interactions, likes, comments |
  | Reels | lo mismo + `ig_reels_avg_watch_time` y `ig_reels_video_view_total_time` (si Meta los da) |
  | Historias | views, reach, replies, shares, total_interactions; al expirar, lo que envíe `story_insights` |
  | Facebook | post_media_view, post_impressions_unique, post_clicks, reacciones, post_video_views |

- **Disponibilidad:** las historias solo se pueden consultar mientras están publicadas (24 h). Se archivan cada 2 h y al expirar llegan sus cifras finales por webhook.
- **Tolerancia a fallas:** cada métrica se pide de forma que, si Meta rechaza una (código 100), se registra en `no_disponibles` y el resto se guarda. Nunca se inventa ni se rellena con ceros.
- **Sincronización incremental:**
  - Lo publicado hace más de 30 días se consulta como máximo una vez por semana; me gusta y comentarios vienen gratis en el listado.
  - El historial solo guarda una foto nueva si las cifras cambiaron.
  - `metrics_updated_at` registra cuándo se pidieron las cifras.
- **Publicaciones eliminadas:** las piezas de la biblioteca que ya no salen en el listado se consultan una por una. Si Meta responde 100, quedan como `eliminado`; se conservan la copia y las cifras guardadas.
- **Tokens vencidos:** si Meta responde 190, la conexión pasa a `token_invalido` y Social Hub → Conexiones pide reconectar.
- **Límite de consultas:** unas 70–80 llamadas al día por cuenta de Instagram, muy por debajo del límite de Meta (~200 por hora por usuario).

## 7. Limitaciones conocidas

- Meta retiró `impressions` para publicaciones de Instagram (la reemplazó por `views`): no se puede mostrar "impresiones" como cifra aparte.
- Las historias anteriores al 29-nov-2026 no se pueden recuperar.
- Si una historia se publica y se borra entre dos revisiones, se pierde.
- `story_insights` requiere activar ese campo en el panel de la app de Meta (producto Instagram → Webhooks).
- Las imágenes de Meta caducan: solo se conserva la copia de las historias y de lo guardado en la biblioteca. **No se copian videos** (decisión del PO).
- La IA no ve imágenes: analiza el texto y las cifras, y habla de coincidencias, no de causas.
- El tiempo de reproducción de reels no se ha visto todavía con datos reales.

## 8. Pruebas ejecutadas

- **Unitarias (Deno), 85 en total.** `contenido_test.ts` (9) cubre:
  - grupos por formato, umbral, maduración;
  - "no disponible" ≠ 0;
  - tasa, ajustes inválidos, datos para la IA;
  - descarte de cifras inventadas;
  - que la fórmula del navegador y la del servidor coincidan.
- **Aislamiento multiempresa:** `supabase/tests/contenido_aislamiento.sql` corre como el admin de la empresa A contra datos sembrados de la empresa B, dentro de una transacción con ROLLBACK. Resultado 2026-11-30: **15 de 15 en verde**. A=empresa 2, B=empresa 1. No ve la biblioteca, notas, historial, categorías, ajustes ni imágenes de B; no puede editar, borrar, anotar (ni siquiera fingiendo ser de A), crear sin la función, sembrar categorías en B ni escribir el análisis de IA. Se verificó que el ROLLBACK no dejó datos de prueba.
- **Aceptación en navegador (§12):** pendiente de la sesión guiada con el PO.

## 9. Riesgos pendientes

1. La aceptación en el navegador con datos reales sigue pendiente.
2. La fórmula existe en dos copias. Mitigación: la prueba que compara ambas.
3. El historial crece con el tiempo (solo lo que cambia, y solo de los últimos 90 días). Conviene una limpieza anual.
4. La fase 3 depende del texto de consentimiento del negocio.
5. Hay otra sesión que trabaja en paralelo en el mismo repositorio: revisar el número de migración antes de crear una nueva.

## 10. Consumo estimado (por empresa, al mes)

| Recurso | Estimado |
|---|---|
| Filas de historial | ~1–3 MB |
| Imágenes de historias | ~20–40 MB (100–300 KB cada una) |
| Imágenes de biblioteca | ~200 KB por elemento guardado |
| Llamadas a Meta | ~2,500 |
| IA | ~US$0.005 por análisis, solo a pedido, con el modelo económico y dentro del presupuesto de la empresa |

## 11. Despliegue

1. Aplicar las migraciones en orden: `supabase_schema_v39.sql`, `v40`, `v41`. Cada una es aditiva y termina con una consulta de verificación.
2. Desplegar las funciones:
   - `npx supabase functions deploy meta-insights --no-verify-jwt`
   - `npx supabase functions deploy meta-webhook --no-verify-jwt`
   - `npx supabase functions deploy contenido-maestro`
3. Publicar el frontend: push a `main` (GitHub Pages).
4. En Meta (app MAHP) → Instagram → Webhooks: suscribir el campo **story_insights**.
5. Verificar con `supabase/tests/contenido_aislamiento.sql`: todas las filas deben dar `ok = true`.
