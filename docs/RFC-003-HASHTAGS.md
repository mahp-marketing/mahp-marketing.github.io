# RFC-003 — Descubrimiento inteligente de hashtags

> Estado: **aprobado por el PO el 2026-12-08** (6 puntos, sin scraping, medición compartida entre empresas). Construido en v55. **v57 (motor inteligente, §7) aprobado el mismo día**: clasificación 95/80/65/50 y giros nuevos Bar y Hotel.

## 1. Objetivo

Recomendar a cada negocio los hashtags de Instagram que más le conviene seguir para descubrir tendencias externas de su nicho, con un score de 0 a 100 explicable. Vive como panel lateral "#️⃣ Hashtags recomendados" en Inspiración → 🔥 Tendencias externas.

## 2. Lo que no se hace y por qué

| Pedido | Decisión | Motivo |
|---|---|---|
| Simular la búsqueda de Instagram | **No** | Scraping: va contra los términos de Meta y arriesga la app (en revisión de Meta) |
| Vistas y total de publicaciones de un hashtag | **No disponible** | La búsqueda oficial (`ig_hashtag_search` → `top_media` / `recent_media`) no los da; se usan **interacciones** (likes + comentarios) |
| Medir todos los hashtags propuestos | **Solo ~10 por semana** | Meta permite 30 hashtags distintos por cuenta en 7 días; las fuentes ya seguidas también cuentan |

## 3. Flujo

1. **Propuesta (IA):** tres capas, 10–12 hashtags cada una.
   - Capa 1: industria.
   - Capa 2: intereses del cliente ideal.
   - Capa 3: temporada, eventos (`calendar_events`) y región.
   La IA da afinidad cualitativa (`directa` / `alta` / `media`), si es local y un motivo; **nunca cifras** (se descartan motivos con números de vistas).
2. **Medición (Instagram, API oficial):** los más relevantes sin medición vigente, sin pasar `30 − 3 de margen` hashtags distintos por cuenta en 7 días. La medición se guarda 7 días en `hashtag_metrics` y se **comparte entre empresas** (dato público del hashtag).
3. **Score (código):**
   - Relevancia (40 %) = base por capa (80 / 60 / 55) + afinidad (+15 / +5 / −10) + evidencia (+5 si la empresa lo usó; +3 por empresa del mismo giro en la comunidad MAHP, desde 2 y hasta +10).
   - Popularidad (30 %) = mediana de interacciones de las destacadas, escala logarítmica (20 000 = 100).
   - Tendencia (20 %) = 60 % proporción de destacadas de los últimos 7 días + 40 % publicaciones nuevas en 24 h (50 = tope de Meta).
   - Geografía (10 %) = 100 si nombra la ciudad o el estado; 80 abreviatura local marcada por la IA (solo capa 3); 30 si es de México; 0 si no.
   - Aprendizaje: ±10 como máximo, con ≥ 3 publicaciones propias maduras que lo usaron: `(índice promedio − 50) / 3`. Hashtags propios con índice ≥ 60 en ≥ 3 publicaciones entran aunque la IA no los proponga.
   - Sin medición: `(0.4 relevancia + 0.1 geografía) / 0.5`, y se muestra aparte como "Sin medir esta semana".
4. **Clasificación:** 90+ Oportunidad excelente · 75 Muy alta · 60 Alta · 40 Media · < 40 Baja.

## 4. Cuándo se calcula

- Lunes 13:00–18:00 UTC (cada hora, las empresas que no alcanzaron en 150 s).
- Al elegir o cambiar el giro.
- Manual (admin/director): una vez cada 6 h, salvo cambio de giro o ciudad.

## 5. Privacidad

La evidencia de la red solo se calcula si la empresa y las demás aceptaron los términos vigentes y son del mismo giro; se muestra únicamente el número de negocios (≥ 2), nunca cuáles ni sus textos.

## 6. Aviso honesto

El laboratorio de señales (RFC-001 §16.13) no encontró que los hashtags predigan el rendimiento propio. Por eso el aprendizaje está acotado a ±10 y se muestra en el desglose.

## 7. v57 — Motor inteligente

**Decisiones del PO (2026-12-08):** clasificación 95 Excelente · 80 Muy alta · 65 Alta · 50 Media · < 50 Baja (reemplaza la de §3); giros nuevos **Bar** y **Hotel** (los demás tipos de negocio caben en los giros existentes: estética → Belleza, dentista y fitness → Salud, moda → Retail, bienes raíces → Inmobiliaria).

Sigue sin poder mostrarse el total de publicaciones ni las vistas de un hashtag (la API oficial no los da; sin scraping). Se agrega el **crecimiento** semana a semana.

1. **Contenido viral antes de recomendar.** Hashtags presentes en las tendencias externas de la empresa (peso = su score) y en las publicaciones destacadas de los hashtags ya medidos (co-ocurrencias, peso = interacciones; sale de la misma consulta a Instagram, sin cupo extra). La IA decide cuáles tienen relación con el giro.
2. **Seis grupos.** La IA propone en cinco: industria, complementarios, tendencias del momento (de la lista viral), estacionales y geográficos. **Emergentes** lo decide el código: interacciones +25 % o más contra la semana anterior (con ≥ 9 destacadas).
3. **Compatibilidad (0–100 %)** = coincidencia semántica 50 % (afinidad de la IA: directa 100, alta 80, media 55; −5 complementarios y tendencias, −10 estacionales y geográficos) + historia en la industria 20 % (índice promedio del hashtag en negocios del giro) + uso en cuentas similares 15 % (25 por negocio, desde 2) + engagement observado 15 % (popularidad). Los factores sin dato reparten su peso.
4. **Score** = compatibilidad 40 % + popularidad 30 % + tendencia 20 % + geografía 10 % + aprendizaje propio ±10. La tendencia incluye el crecimiento: 40 % frescura + 30 % ritmo + 30 % empuje (−50 % → 0, +50 % → 100).
5. **Aprendizaje por industria** (`hashtag_industry_performance`): industria, hashtag, número de negocios y de publicaciones, índice promedio. Se recalcula en cada corrida con las publicaciones de los negocios del giro que aceptaron compartir; solo hashtags usados por ≥ 3 negocios y nunca cuáles. Los que rinden ≥ 65 entran a las recomendaciones del giro aunque la IA no los proponga.
6. **Historial** (`hashtag_metrics_history`): una foto por hashtag y semana; el crecimiento y los emergentes aparecen desde la segunda semana de mediciones.

