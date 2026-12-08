# RFC-003 — Descubrimiento inteligente de hashtags

> Estado: **aprobado por el PO el 2026-12-08** (6 puntos, sin scraping, medición compartida entre empresas). Construido en v55.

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
