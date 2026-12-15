# Inspiración — Lo Mejor de MAHP

> Bloque **💡 Inspiración** de la pestaña **Calendario** (`empresa.html`, `directivo.html`, `colaborador.html`).
> v47 cubre las fases 1 y 2: base y Lo Mejor de MAHP. La fase 3 (tendencias externas) y la fase 4 (oportunidades e Índice de Inspiración) están pendientes.

## 1. Auditoría y decisiones (PO, 2026-12-01)

| Tema | Hallazgo | Decisión |
|---|---|---|
| Ubicación | No existía un "Calendario de Contenido" en Social Hub; el calendario es una pestaña aparte | El bloque va en la pestaña Calendario, debajo del calendario |
| Giro | `companies` no tenía industria | Nueva columna `companies.industry`; la elige el company_admin |
| Privacidad | Compartir contenido entre empresas rompe el aislamiento acordado; la imagen identifica al negocio | La autorización viene de aceptar los **términos de la comunidad** (para crecer como comunidad). Se comparte imagen, formato, red, giro, fecha y cifras; **nunca** el nombre de la empresa ni el texto. |
| Texto legal | Ninguno aceptado hoy | **No se redacta aquí.** El super_admin lo pega y publica en Administración → "Términos de la comunidad MAHP". Sin términos publicados no se comparte nada. |
| Fuentes externas | TikTok y Google Trends no tienen API oficial; Instagram por hashtag requiere revisión de Meta | Fase 3: YouTube Shorts (API oficial) y cuentas de Instagram elegidas por cada empresa (Business Discovery) |

## 2. Modelo de datos (`supabase_schema_v47.sql`)

- **`companies.industry`**: restaurante, cafetería, retail, belleza, servicios, salud, educación, inmobiliaria, automotriz, bar, hotel u otro. Con "otro" el negocio escribe su categoría (`companies.industry_other`, v58) y la IA la usa como giro. Se cambia con `set_company_industry()` (botón ✏️ Cambiar giro), solo company_admin o super_admin.
- **`platform_terms`**: versiones publicadas de los términos.
  - Todos los usuarios con sesión las leen; solo el super_admin publica.
  - Una versión no se edita: para cambiarla se publica otra.
- **`company_terms_acceptance`**: qué empresa aceptó qué versión, quién y cuándo.
  - Se acepta con `accept_platform_terms()`, solo el company_admin y solo la versión vigente.
  - La aceptación queda en `audit_log` como `terminos_aceptados`.
- **`inspiration_items`**: caché diaria del ranking.
  - El navegador no puede leer la tabla. Guarda `source_company`, `media_id` y `caption` solo para el cálculo y la IA.
- **`get_mahp_inspiration(días, giro, límite)`**: la única lectura para el navegador.
  - Devuelve formato, red, giro, fecha, miniatura, cifras, engagement, score, patrón y `es_mia`.
  - Nunca devuelve la empresa, el `media_id` ni el texto.
- **`inspiration_adaptations`**: versiones adaptadas, privadas de cada empresa.
- **`ai_usage.use_case`** admite `inspiracion`.

## 3. Ranking y anonimización

- **Quiénes participan:** solo las empresas activas que aceptaron la **versión vigente** de los términos (`sharing_companies()`). Si se publica una versión nueva, nadie comparte hasta que la acepte.
- **Qué piezas entran:** publicaciones y reels de los últimos 7, 30 o 90 días con cifras y que sigan disponibles. Las historias no entran, porque no tienen me gusta ni comentarios.
- **Score MAHP:**
  - puntos = visualizaciones × 0.1 + likes × 1 + comentarios × 3 + compartidos × 5 + guardados × 5;
  - el score (0–100) es el percentil de esos puntos dentro del mismo formato (reel o publicación) y periodo.
- **Engagement** = (likes + comentarios + compartidos + guardados) ÷ alcance × 100.
- **Caché:** `refresh_mahp_inspiration()` corre con pg_cron `inspiracion-diaria` a las 11:00 UTC, después de `meta-insights`. Guarda 7 días y reutiliza el patrón ya detectado para una misma pieza.

## 4. Inteligencia artificial (Edge Function `inspiracion`)

- **`patrones`:** una llamada por lote de hasta 10 piezas sin patrón, comparadas entre sí.
  - Se cobra a la empresa que abrió la vista; el resultado queda en la caché del día para todas.
  - Cada pieza se intenta una vez por día.
  - Se descarta el patrón si trae cifras que no vienen de los datos o si copia 7 o más palabras seguidas del texto original.
- **`adaptar`:** produce idea, gancho, guion, copy, CTA, hashtags y formato para el negocio del usuario.
  - Usa el giro y la información que el negocio publicó en "Información para la IA".
  - Precios, horarios y productos solo salen de ahí; si faltan, la IA usa `[dato]`.
  - Se rechaza y se reintenta una vez si trae cifras sin fuente o si copia la referencia.
  - Se guarda en `inspiration_adaptations`.
- **Lógica pura y validaciones:** `_shared/ai/inspiracion.ts`, con pruebas en `inspiracion_test.ts` (5).

## 5. Interfaz

`js/shared/inspiracion.js`, un bloque desplegable como los demás:
- **Avisos:** elegir el giro (admin), términos sin publicar, o "Leer términos" para aceptarlos (admin).
- **Columna 🏆 Lo Mejor de MAHP:** filtros de 7, 30 o 90 días y por giro. Cada tarjeta muestra la miniatura con el score, formato, red, giro, fecha, alcance, visualizaciones, likes, comentarios, compartidos, guardados, engagement, el patrón detectado y **✨ Generar versión adaptada** (con "Copiar copy y hashtags").
- **Columna 🔥 Tendencias externas:** marcada como "próximamente" (fase 3).
- **Administración:** tarjeta "📜 Términos de la comunidad MAHP" para publicar versiones y ver cuántas empresas aceptaron.

## 6. Pruebas

- **Unitarias:** `inspiracion_test.ts` (5).
- **Privacidad:** `supabase/tests/inspiracion_privacidad.sql`, dentro de una transacción con ROLLBACK, como el admin de una empresa con el límite de 8 s. Comprueba que:
  - ve la pieza de otra empresa sin la empresa, el `media_id` ni el texto;
  - no lee la caché ni las aceptaciones de otros;
  - no publica términos ni los acepta por otra empresa;
  - no cambia el giro de otra empresa;
  - no ve versiones adaptadas ajenas;
  - una empresa que no aceptó no aparece.
- **Resultado del 2026-12-01:** 9 de 9 en verde. Se verificó que el ROLLBACK no dejó términos, aceptaciones, piezas ni giros de prueba.

## 7. Pendiente

- **Fase 4:** 🚀 Oportunidades detectadas, motor 40/40/20, Top 10 diarios e Índice de Inspiración (0–100).
- **Texto legal:** se publicó la versión 2026-12 el 2026-12-01, aprobada por el PO. Los datos entre [corchetes] se llenan al iniciar la fase de comercialización, con una versión nueva que las empresas deberán aceptar otra vez.
- **Dejar de participar:** `leave_platform_terms()` (v48), con efecto inmediato.

## 8. Fase 3 — Tendencias externas (v49)

- **Fuentes.** Cada empresa sigue hasta 20 fuentes en `trend_sources` (v56; antes 8), de ellas máximo 5 búsquedas de YouTube. Las agregan y quitan el admin y el director; leen todos los miembros. Hay dos tipos:
  - **Búsqueda en YouTube Shorts:** YouTube Data API v3 con la clave `YOUTUBE_API_KEY`, guardada como secreto de Supabase.
    - `search.list`: videos cortos de los últimos 14 días, región MX, en español, ordenados por visualizaciones, hasta 15 por búsqueda.
    - `videos.list`: estadísticas y duración; solo Shorts de 3 min o menos.
    - Cuota: ~101 unidades por búsqueda; el límite diario gratis es de 10,000.
  - **Cuenta de Instagram de referencia:** Business Discovery de Meta con la conexión de Instagram de la empresa. Solo cuentas profesionales públicas: sus publicaciones de los últimos 30 días con likes, comentarios y seguidores.
- **Cifras.** Solo las que da cada plataforma:
  - YouTube no da compartidos;
  - Instagram no da visualizaciones de cuentas ajenas;
  - si los likes están ocultos, no hay engagement (no es 0).
  - "Crecimiento" = visualizaciones (YouTube) o interacciones (Instagram) por día desde la publicación.
  - Engagement = (likes + comentarios) ÷ visualizaciones (YouTube) o ÷ seguidores (Instagram).
- **Comparación con la propia cuenta (2026-12-15):** solo en fuentes de cuenta de Instagram. `medianaCuenta()` toma la mediana de interacciones de las otras publicaciones (de las últimas 20), sin las de menos de 48 h ni las de me gusta ocultos, y exige 5 como mínimo. Se guarda en `metrics.account_median` y `metrics.account_posts`. No cambia el puntaje.
- **Puntaje (0–100):** promedio del percentil del crecimiento por día y del percentil del engagement, dentro de la misma plataforma. 🟢 Muy alta ≥ 80 · 🟡 Media 50–79 · 🔴 Baja < 50.
- **Análisis de IA bajo pedido:** por qué funciona, patrón, emoción, gatillo psicológico, formato, dificultad de producirlo (baja, media o alta) y una idea para tu negocio.
  - Cada análisis se guarda en la tendencia y se cobra una vez, con use_case `inspiracion`.
  - Una frase con cifras que no vienen de los datos se descarta.
- **Actualización:** pg_cron `tendencias-diarias` a las 10:30 UTC, o el botón ↻ (admin y director) una vez cada 30 min. Una fuente recién agregada se consulta al momento. Lo publicado hace más de 45 días se borra.
- **Código:** `_shared/ai/tendencias.ts` (7 pruebas en `tendencias_test.ts`) y la Edge Function `tendencias`, desplegada con `--no-verify-jwt` por el cron.
- **Aislamiento:** `supabase/tests/tendencias_aislamiento.sql`. Resultado del 2026-12-01: 6 de 6 en verde; el ROLLBACK no dejó datos.
- **No incluidos:** TikTok y Google Trends no tienen API oficial; Instagram por hashtag requiere la revisión "Instagram Public Content Access" de Meta.
