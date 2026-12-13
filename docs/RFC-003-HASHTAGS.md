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

## 8. v59 — Hashtag Opportunities

Pedido del PO (2026-12-08): no recomendar solo los hashtags más grandes, sino las mejores oportunidades. Decisiones: "Alta Conversión" se llama **Alto rendimiento comprobado** (no se miden ventas) y la vista es un selector **Recomendados | Oportunidades** en el mismo panel.

1. **Opportunity Score (0–100)** = compatibilidad 35 % + crecimiento 25 % + engagement promedio 20 % + geografía 10 % + competencia inversa 10 % + aprendizaje propio ±10. Solo para hashtags medidos con Instagram; los factores sin dato (p. ej. crecimiento sin semana anterior) reparten su peso.
   - Crecimiento en puntos: −50 % o menos = 0, estable = 40, +100 % o más = 100.
   - Engagement promedio: mediana de interacciones de las publicaciones **recientes** con el hashtag (escala log, 500 = 100); se pide en la misma consulta de `recent_media`, sin gastar cupo. Necesita ≥ 5 publicaciones.
   - **Competencia estimada** (Instagram no da el total de publicaciones): 50 % volumen (publicaciones nuevas en 24 h, tope de Meta 50) + 50 % barrera de entrada (interacciones del cuartil bajo de las destacadas, escala log, 20 000 = máx.). Baja < 0.35 ≤ Media < 0.6 ≤ Alta < 0.8 ≤ Muy alta.
2. **Etiquetas** (primera que se cumple): 🏆 Alto rendimiento comprobado (índice ≥ 65 en ≥ 3 publicaciones propias o en ≥ 3 negocios del giro) → ❌ Sobreutilizado (competencia muy alta y compatibilidad < 60 o a la baja) → ⚠️ Saturado (competencia muy alta) → 🚀 Oportunidad Emergente (compatibilidad ≥ 80, crecimiento ≥ 25 %, competencia baja o media) → 🔥 Tendencia Acelerada (crecimiento ≥ 50 %) → 📈 Crecimiento Constante (3 subidas semanales seguidas).
3. **Micro nichos**: grupo nuevo de la IA (nichos derivados y específicos, p. ej. #cocinadeautor); +8 de prioridad al elegir qué medir.
4. **Seguimiento**: hasta 14 mediciones por semana; primero hasta 8 hashtags con historia (se vuelven a medir cada semana para tener crecimiento), luego los nuevos. Los mejores medidos la semana anterior se conservan aunque la IA no los repita. Una medición vale ~5.5 días para que el cron del lunes siguiente la renueve.
5. **Probabilidad de crecimiento a 30 días**: solo con ≥ 4 semanas de historia. Paseo aleatorio con deriva sobre el log de la mediana semanal; la deriva se encoge con pocas semanas (n/(n+3)), la volatilidad tiene piso de 0.15 y el resultado va de 5 a 95 %. Confianza: Baja 4–5 semanas, Media 6–7, Alta ≥ 8. Cada predicción se guarda en `hashtag_growth_predictions` y el cron la cierra con la primera medición desde el horizonte (`crecio`), para medir su precisión.

## 9. v72 — Hashtag Opportunities + Early Trend Detector

Pedido del PO (2026-12-13): plataforma de inteligencia predictiva; oportunidad antes que popularidad. Decisiones: fórmula 35/30/20/15, 4 bloques, feed solo con resumen, solo el giro de la empresa.

| Pedido | Decisión | Motivo |
|---|---|---|
| Vistas, total de publicaciones, número de creadores, audio | **No disponible** | La búsqueda oficial de hashtags no los da; sin scraping |
| Engagement en % | **Interacciones** | Requiere los seguidores de cada cuenta, que la búsqueda por hashtag no da |
| Endpoints REST `/hashtags/...` | **Acciones de la función `hashtags`** | Arquitectura actual de MAHP (Edge Functions + RLS) |
| Elegir otra industria | **Solo el giro de la empresa** | El cupo de Meta (30 hashtags por semana) se dedica a lo que le sirve |

Fases: 1 detector + 4 bloques (v72, hecha) · 2 Opportunity Feed (temas, formato y palabras clave de las destacadas; solo el resumen) · 3 predicción 7/30/90 días (90 solo con ≥ 12 semanas) · 4 aprendizaje con los hashtags de las publicaciones propias.

1. **Velocidad** = crecimiento % de publicaciones nuevas en 24 h (nulo si la base < 3 o las dos semanas en el tope de 50) + crecimiento % de la mediana de interacciones de las destacadas. Se usa en el Opportunity Score (puntos −50 % → 0, 0 → 40, +100 % → 100) y en el grupo Emergentes.
2. **Opportunity Score** = compatibilidad (+10 si nombra la ciudad o el estado) 35 % + crecimiento 30 % + engagement promedio 20 % + competencia inversa 15 % + aprendizaje ±10; los factores sin dato reparten su peso.
3. **Competencia** 0–100 = 50 % volumen (nuevas en 24 h / 50) + 50 % barrera (cuartil bajo de interacciones de las destacadas, log, 20 000 = 100). Niveles 20/35/60/80. Extrema → etiqueta Saturado o Sobreutilizado.
4. **Detector**: compatibilidad > 75, velocidad > 30, competencia < 50, engagement > promedio de los hashtags medidos de la corrida (≥ 3). Confianza Alta = los dos crecimientos + ≥ 20 destacadas + ≥ 3 semanas; Media = ≥ 9 destacadas; Baja el resto. Pone la etiqueta 🚀 emergente (sobre acelerada/constante, nunca sobre rendimiento comprobado), guarda `hashtag_emerging_alerts` y notifica a administrador y director solo las nuevas en 4 semanas.
5. **Bloques**: Oportunidades (≥ 65 y no saturado) · Emergentes (detector) · Recomendados (score del §7 por grupo, sin saturados) · Saturados (< 50 o competencia Extrema), 5 por bloque con «Ver los N».

## 10. v74 — Opportunity Feed (fase 2)

1. Entrada: las destacadas (`top_media`) de los hashtags medidos en la corrida; sin consultas extra a Meta. Se quitan @, enlaces y textos repetidos; máximo 80, las de más interacciones.
2. IA (`SISTEMA_FEED`): 2–6 temas relacionados con el giro, cada uno con ≥ 3 publicaciones (índices), palabras clave e idea; sin cifras ni nombres de cuentas (se validan).
3. Código: formato dominante (`media_type`), hashtags del tema (≥ 2 publicaciones o medidos), interacciones promedio, crecimiento = velocidad promedio de los hashtags de origen, confianza Alta ≥ 15 / Media ≥ 6 / Baja.
4. Se guarda solo el resumen por empresa y semana (`hashtag_opportunity_feed`); si una corrida no mide nada nuevo se conserva el anterior. Audio, vistas y engagement % no existen en la API oficial.

## 11. v75 — Motor predictivo a 7, 30 y 90 días (fase 3)

Mismo modelo del §8.5 (paseo aleatorio con deriva encogida n/(n+3), volatilidad con piso 0.15, tope 5–95 %), con el horizonte en semanas (7/7, 30/7, 90/7). Mínimo de historia: 4 semanas para 7 y 30 días, 12 para 90. Confianza: 7 y 30 días Media ≥ 6 y Alta ≥ 8 semanas; 90 días Media ≥ 16 y Alta ≥ 24. Una predicción por hashtag, semana y horizonte en `hashtag_growth_predictions`; `resolverPredicciones` las cierra con la primera medición desde su horizonte. Con la medición semanal, la de 90 días aparece a partir de marzo de 2027 para los hashtags que se sigan midiendo.

## 12. v76 — Aprendizaje continuo (fase 4)

1. `hashtag_post_performance`: por publicación propia madura (índice v40 no nulo) y hashtag, métricas reales de Meta (views, likes, comments, shares, saved, interacciones, tasa) e índice. Se reescribe en cada corrida semanal y en el cron diario.
2. `{ modo: 'aprender' }` (cron diario 12:15 UTC): por cada empresa con recomendaciones, `reaprender` resta el ajuste anterior y suma el nuevo (`(índice − 50) / 3`, ±10, ≥ 3 publicaciones) en score y Opportunity Score, y pone o quita 🏆 rendimiento comprobado (vuelve a 🚀 si el detector la había marcado). Sin IA ni consultas a Meta.
3. El aprendizaje entre negocios sigue en `hashtag_industry_performance` (§7.5), sin identificar empresas.
