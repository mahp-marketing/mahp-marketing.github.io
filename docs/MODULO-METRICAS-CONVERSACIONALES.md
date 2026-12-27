# Métricas conversacionales — Seguimiento de respuestas (Social Hub)

> Módulo de Social Hub (`empresa.html`, `directivo.html`, `colaborador.html` → pestaña Social Hub).
> Inspirado en "Seguimiento de respuestas a mensajes" de Instagram.
> Versiones: v43 (tarjeta inicial), v44 (excluir despedidas y conversaciones sin respuesta registrada), v45 (rendimiento), v46 (series de tiempo y panel completo), v84 (conversaciones resueltas por la IA).

## 1. Auditoría de fuentes de datos

| Dato | Tabla / origen | Escribe |
|---|---|---|
| Conversaciones | `conversations` (v20): una por cliente y red | `meta-webhook` |
| Mensajes recibidos | `messages` con `direction='inbound'` y `sent_at` = hora real de Meta | `meta-webhook` |
| Respuestas del equipo | `messages` con `direction='outbound'` y `sender_type='agente'`, enviadas desde MAHP o desde la app de Meta (ecos) | `meta-send-message`, `meta-webhook` |
| Respuestas de la IA | `messages` con `sender_type='ia'` (modo automático); los borradores van en `ai_responses` y no cuentan | `meta-webhook` |
| Promociones masivas | `promo_broadcasts` (v42): **se excluyen** de las respuestas | `promociones` |

Meta no expone por API su indicador de respuesta, así que MAHP calcula el suyo con estos datos.

## 2. Reglas de cálculo

- **Mensaje recibido:** el primer mensaje del cliente después de una respuesta del negocio. Varios mensajes seguidos cuentan como uno.
- **Primera respuesta:** el primer mensaje saliente siguiente en la conversación, del equipo o de la IA, **dentro de 24 h**. Las promociones masivas no cuentan.
  - Después de 24 h, Meta ya no permite responder: lo que se envía después es el negocio escribiendo de nuevo, y el mensaje cuenta como **sin respuesta a tiempo**.
  - Sin esta regla, con datos de La Casa del Centro, el promedio salía en ~9 h, inflado por salidas de días después (una de 17 días). Con la regla es de 96 min, con un tiempo típico de 6.5 min.
- **Comparación con el periodo anterior:** solo se muestra si ese periodo tiene al menos 10 mensajes recibidos (`MIN_COMPARABLE`); los datos empiezan a inicios de noviembre de 2026.
- **No cuentan como "sin respuesta":**
  - los mensajes de menos de 1 h, porque aún pueden contestarse;
  - las despedidas cortas sin contestar ("gracias", "ok", "perfecto", sin "?");
  - los mensajes de conversaciones sin ninguna respuesta registrada en MAHP (v44).
- **Tiempo de primera respuesta** = minutos entre recibido y respondido. Se muestran:
  - el **promedio**, que pidió el PO;
  - el **tiempo típico** (mediana), porque el promedio se infla con mensajes de la noche contestados en la mañana.

## 3. Métricas

| # | Métrica | Fórmula |
|---|---|---|
| 1 | Tiempo promedio de primera respuesta | `avg(minutos)` y la mediana, en total y por día, semana o mes; tendencia contra el periodo anterior de igual duración |
| 2 | % respondidos | respondidos ÷ recibidos; % sin responder = 1 − eso; evolución por periodo |
| 3 | Nivel | Bajo < 60% en < 1 h · Medio 60–75% · Bueno ≥ 75% en < 1 h · Alto ≥ 90% en < 10 min (decisión del PO, 2026-12-01). Muestra la regla del siguiente nivel y cuántas respuestas a tiempo faltaron. |
| 4 | Respuestas de IA | respuestas de IA ÷ mensajes del cliente, y respuestas de IA ÷ conversaciones con mensajes del cliente (el PO pidió las dos) |
| 6 | Conversaciones resueltas por IA (v84) | conversaciones con mensajes del cliente donde la IA contestó al menos una vez, nadie del equipo respondió y no hubo transferencia (`ai_escalada` en `audit_log`) ÷ conversaciones con mensajes del cliente. También devuelve `atendidas_equipo` y `transferidas` |
| 5 | Automatización | respondidos por IA ÷ respondidos (el resto es manual); tendencia por periodo |
| — | Insights | conversaciones pendientes por más de 24 h, cambio del promedio ≥ 10%, fin de semana contra entre semana (≥ 10 puntos), horas lentas, nivel de automatización, siguiente nivel, promedio inflado contra el tiempo típico |

## 4. Arquitectura

- **SQL:** `message_response_timeseries(company_id, días, 'dia'|'semana'|'mes', red)`, en `supabase_schema_v46.sql`.
  - Es SECURITY DEFINER y empieza por la autorización: solo super_admin o un miembro de esa empresa.
  - La primera respuesta se calcula con funciones de ventana y usa los índices de v45.
  - Devuelve `actual`, `anterior`, `serie`, `semana`, `horas` y `pendientes_24h`.
  - Es de solo lectura.
- **Lógica pura:** `js/shared/respuestasCalculo.js` (niveles, tendencias, insights). Pruebas en `supabase/functions/_shared/ai/respuestas_calculo_test.ts`.
- **Panel:** `js/shared/respuestas.js`. Incluye filtros (red, 7/30/90 días, por día, semana o mes), el nivel con su escala de 4 escalones y lo que falta para el siguiente, 4 tarjetas KPI con barras y tendencia, 4 gráficas SVG propias e insights. Se adapta al celular.
- La función anterior, `message_response_stats` (v45), se conserva por compatibilidad, pero el panel ya no la usa.

## 5. Riesgos y limitaciones

- Antes del 22 de noviembre de 2026 hay respuestas dadas desde la app de Meta que MAHP no guardó, así que las tendencias de esas semanas se ven peor de lo real.
- El número puede variar del de Instagram: Meta no publica su fórmula.
- La detección de despedidas usa palabras clave en español.

## 6. Pruebas

- **Unitarias:** `respuestas_calculo_test.ts` (7) cubre niveles, siguiente nivel, tendencias, automatización, IA por mensaje y por conversación, insights y formato de tiempo.
- **SQL** (2026-12-01): se corrió como `authenticated` con `statement_timeout = 8s`:
  - 90 días por día: 0.07 s;
  - 30 días por mes: 0.04 s;
  - pedir otra empresa responde "No autorizado".
- **Resultado en La Casa del Centro (30 días):** 414 mensajes recibidos, 94% respondidos a tiempo, 67% en menos de 1 h, tiempo típico de 6.5 min, IA en menos de 1 min contra el equipo en ~2.2 h, y 24 conversaciones pendientes por más de 24 h.

## 7. Despliegue

1. Aplicar `supabase_schema_v46.sql`.
2. Publicar el frontend con push a `main`.
