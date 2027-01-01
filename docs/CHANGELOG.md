# CHANGELOG — Marketing Activity Hub Pro

> Capítulo 29 del `PROJECT-BLUEPRINT.md`. Bitácora del producto y de esta
> misma documentación. Arranca en el punto donde se formalizó `/docs` — el
> historial de commits completo sigue siendo la fuente de verdad técnica
> (`git log`); este archivo es la narrativa legible de qué cambió y por qué.
>
> Formato: más reciente arriba. Cada entrada indica si es cambio de **producto**
> o de **documentación**.

---

## 2027-01-01 — Producto: las notificaciones llevan a su sección

- **Notificaciones con destino** (`js/shared/notifDestino.js`, `js/ui.js`, `assets/styles.css`). Al presionar una notificación se cierra el panel y la app abre la parte de MAHP que corresponde:
  - Tendencia emergente → Calendario → Inspiración → Tendencias externas.
  - Calendario predictivo, listo o con falla → Calendario → Inspiración → Contenido Predictivo.
  - Video o imagen con IA → Contenido → Contenido IA.
  - Actividad asignada, avance reportado u observación editada → Mis tareas o Calendario, y resalta la actividad.
- El destino se saca del texto de la notificación, así que también funciona con las notificaciones que ya existían. No hubo cambios en la base de datos. Las notificaciones que no tienen destino en la pantalla actual se quedan como antes, sin el enlace «Ver →».

## 2026-12-27 — Producto: por qué transfiere la IA (v85)

- **Análisis de transferencias** en Seguimiento de respuestas (`supabase_schema_v85.sql`, Edge Function `ia-transferencias`, `js/shared/transferenciasIA.js`). El botón «Analizar transferencias» toma la última semana de UNA empresa: los motivos de `audit_log` (`ai_escalada`) y la pregunta del cliente (`ai_responses.trigger_message_id`), sin nombres y con teléfonos, correos, enlaces y @usuarios tapados. Separa las fallas técnicas y le pide a Claude patrones y exactamente 3 soluciones. Se guarda en `ai_handoff_analyses`, con RLS por empresa.
- **Elegir una solución** (`aplicar_solucion_transferencias`, solo el administrador) crea borradores en `knowledge_entries` con la pregunta que la empresa debe contestar; la IA solo usa lo publicado. También baja la confianza mínima si la solución lo pide, nunca por debajo de 0.60 ni más de 0.10 de una vez. Solo se puede elegir una solución por análisis. Administrador y director generan; máximo 3 análisis por empresa al día, con costo en el presupuesto de la empresa (`use_case` `transferencias`).
- Decisiones del PO del 2026-12-27: borradores + ajustes; ambos generan y el admin aplica; semanal a pedido; motivo + pregunta del cliente.

## 2026-12-27 — Producto: conversaciones resueltas por la IA (v84) y filtros de contenido

- **Conversaciones resueltas por la IA** (Seguimiento de respuestas, `supabase_schema_v84.sql`). Tarjeta nueva «💬 Conversaciones resueltas por IA»: cuántas resolvió la IA sola de las conversaciones recibidas, con su %, barra IA contra el resto, transferidas y comparación con el periodo anterior. Definición elegida por el PO: la IA contestó al menos una vez, nadie del equipo respondió y la IA no transfirió. Las transferencias se leen de `audit_log` (`ai_escalada`), porque `ai_paused` se borra al resolver. v84 agrega un índice en `audit_log (company_id, action, created_at)`. Mientras v84 no esté aplicada, la tarjeta muestra solo las conversaciones recibidas.
- **Periodo de los mensajes** (Seguimiento de respuestas, v84). Los botones 7/30/90 días se cambian por la misma fila de periodo del contenido: hoy, ayer, 7/30/90 días, esta semana, este mes, mes pasado o fechas con hora, sin «todo el historial» porque el máximo es de 180 días. `message_response_timeseries` recibe ahora `p_desde` y `p_hasta`; se borra la firma de 4 parámetros. El periodo anterior es el de igual duración. Mientras v84 no esté aplicada, el panel calcula por días y lo avisa. La lógica de periodos se comparte en `js/shared/periodos.js`.
- **Contenido de Instagram y Mejor contenido**: filtro de periodo (hoy, ayer, 7/30/90 días, semana, mes, mes pasado, todo, o fechas con hora), filtros combinables y ranking numerado #1, #2… al ordenar por reproducciones, alcance o interacciones.

## 2026-12-23 — Producto: Fase 0 del Performance Intelligence Engine (v82 aplicada el 2026-12-26; funciones y v83 pendientes)

Aislamiento por empresa de las piezas de Meta y de sus etiquetas. Detalle, orden de aplicación y pruebas en `docs/RFC-008-PERFORMANCE-INTELLIGENCE-ENGINE.md`.

- `supabase_schema_v82.sql` (paso A): agrega `UNIQUE (company_id, channel, media_id)` en `meta_content_insights` y `UNIQUE (company_id, source, channel, media_id)` en `content_features`, y conserva las claves globales. Antes verifica que no haya repetidos.
- `supabase_schema_v83.sql` (paso B, después del despliegue): quita las claves globales y deja índices no únicos.
- `supabase_schema_v82_revertir.sql` y `supabase_schema_v83_revertir.sql`: reversiones que no borran filas y se detienen si no es seguro revertir.
- `meta-insights` y `predictivo` usan las claves por empresa y filtran por empresa al leer cifras previas, archivar historias y decidir qué falta etiquetar.
- Ninguna migración cambia filas; RLS sin cambios.

---

## 2026-12-21 — Producto: transferencias en «No contestados» y barra de pestañas

Sin cambios de base de datos ni funciones. Solo `js/shared/socialHub.js` y `assets/styles.css`.

- **Transferencias en «⏳ No contestados».** Cuando la IA contesta con el mensaje de transferencia, la conversación queda pausada para una persona (`ai_paused`). Ahora aparece en «No contestados» con la etiqueta naranja «🙋 Transferida» mientras ninguna persona haya escrito después. Sale de la lista cuando alguien del equipo contesta o cuando se marca como resuelta, porque el trigger de v31 limpia la pausa. El contador de la pestaña usa la misma regla.
- **Barra para deslizar las pestañas.** Cuando Facebook, Instagram y No contestados no caben en la columna, aparece una barra delgada para deslizarlas. La pestaña elegida se desplaza hasta quedar visible.

## 2026-12-21 — Producto: rediseño de experiencia

Sin cambios de base de datos, rutas ni permisos. Cálculos con pruebas en `tests/unit/rediseno.test.mjs`.

- **Resumen**: siguiente acción recomendada (dice si sale de los datos o de la IA), tarjetas de actividad, campañas, contenido publicado y oportunidades, filtros de periodo y campaña, gráfica con tabla. La tendencia solo aparece si hay historial que cubra el periodo anterior.
- **Investigación de mercado**: primero hallazgos y recomendaciones; índice y secciones plegables; fuentes verificadas y estimaciones se distinguen a la vista. El texto y las fuentes no cambian.
- **Biblioteca de Contenido IA**: estado vacío con Subir fotos, Crear publicación y Preparar campaña; tarjetas con tipo, estado y campaña; filtro por fecha.
- **Métricas de publicaciones**: comparación con el promedio del negocio (misma red y formato, mínimo 5 piezas, 90 días), resultado más relevante y una idea «Para probar», que es una regla fija y no un texto de IA.
- **Respuestas guardadas**: tarjetas plegables, filtros por tema y estado, Borrar dentro del menú ⋯ con la confirmación de siempre.
- **Navegación**: secciones agrupadas; menú lateral desde 1100 px, barra inferior en tablet y hoja «Más» en celular.

## 2026-12-20 — Producto: calendario predictivo para colaboradores y cuadro «Seleccionar»

- Los colaboradores ven el 🔮 Calendario predictivo en su pestaña Calendario y pueden «📅 Agregar al calendario» (una, las seleccionadas o todas). Lo que agregan queda asignado a ellos. Generar, «Otra idea», «Descartar» y elegir responsable siguen siendo del administrador y el director.
- Cada publicación trae un cuadro «Seleccionar» visible y el pie suma «Seleccionar todas».
- `predictivo`, acción `aceptar`: acepta el rol `collaborator` y fuerza `assigned_to` a ese usuario. Sin cambios de base de datos.

## 2026-12-18 — Producto: metas de seguidores logradas

- Al llegar a una meta («Llegar a» o «Ganancia») se sigue viendo el avance: la barra se pone verde, el porcentaje sigue subiendo (p. ej. 135%) y aparece «✅ Meta lograda · +35% de más (70 seguidores)».
- Aplica en la tarjeta de Seguidores actuales, la lista de metas y el panel de metas en curso. El porcentaje real se calcula en el navegador con `total_actual` y `gain_actual`; la vista `follower_goals_progress` (con tope de 100%) no cambia. Sin cambios de base de datos.

## 2026-12-15 — Producto: promociones diarias y pausa (v79)

- «⏰ Programar» ofrece «Una sola vez» o «🔁 Todos los días», con último día opcional. La diaria va a quien escribió en las últimas 24 h y aún no la recibió: cada persona la recibe una sola vez.
- Botones «⏸️ Pausar» y «▶️ Reanudar» en cada programada, también a medio envío. Al reanudar una diaria cuya hora ya pasó, espera al día siguiente.
- `promo_schedules` suma `repeat_daily`, `timezone`, `ends_at`, `paused_at`, `last_run_at`, `sent_total`; `promo_broadcasts.schedule_id`; nueva `promo_programada_siguiente()`. `promociones` suma `pausar` y `reanudar`.
## 2026-12-16 — Producto: botón «📅 Agregar al calendario» en el calendario predictivo

- Cada publicación propuesta trae su botón «📅 Agregar al calendario» (administrador y director), con el responsable elegido. Los botones del pie ahora dicen «Agregar seleccionadas» y «Agregar todas». En Contenido Predictivo, «Lo publico» pasa a llamarse igual. Agrega la actividad al calendario de MAHP; no publica en Instagram ni Facebook.
- **Corrección:** el panel se quedaba en «Cargando calendario predictivo…» desde el 2026-12-15 (faltaba importar `cargarVerdes`).

## 2026-12-15 — Producto: elegir personas para la prueba y filtros por seguidores

- Modo prueba: buscador por nombre, @usuario o etiqueta, con filtros de seguidores y de si nos siguen, para elegir hasta 20 personas. Si no se elige a nadie, va a todos los contactos de prueba.
- Directorio: filtros «Nos siguen / No nos siguen / Sin dato», rango de seguidores y orden por seguidores o nombre. La búsqueda ignora acentos.
- `promociones` acepta `identidades: [id]` solo con `prueba: true`; también sirve al programar (`promo_pendientes` recibe `p_ids`).

## 2026-12-15 — Producto: gancho de 125 caracteres, perfil de Instagram y comparación con la propia cuenta

- **👀 Antes de «más»:** los textos para Instagram muestran lo que se lee sin tocar «más» (unos 125 caracteres) y avisan si la primera frase se corta o si empiezan con hashtag o mención. Se actualiza al escribir. Está en Oportunidades, Predictivo (también en el calendario), Inspiración, Acciones de Contenido IA con plataforma Instagram, y texto sugerido de imágenes y videos. Código: `js/shared/ganchoInstagram.js`, sin IA. Los borradores del agente no lo llevan: no dicen para qué red son.
- **📸 Tu perfil de Instagram** (Inteligencia › Auditoría): calificación 0–100 con consejos ordenados por lo que más puntos recupera. Se lee en vivo y se calcula con reglas (`perfilInstagram.ts`, acción `perfil_instagram` de `inteligencia`). No usa IA ni guarda datos.
- **Comparación con lo normal de la cuenta:** cada publicación de una cuenta seguida dice cuántas veces supera la mediana de sus otras publicaciones. No aplica a hashtags: Instagram no dice de qué cuenta son.
- **🟢 Hashtags en verde (PO):** en cada lista sugerida, los 5 con mejores resultados van en verde; no se quita ni se reordena ninguno. Primero cuentan los que la empresa ya usó (índice promedio de `hashtag_post_performance`) y rindieron igual o mejor que lo normal; después, los medidos por Opportunity Score; al final, los que rindieron menos. Sin datos no se marca. Código: `js/shared/hashtagsVerdes.js`.
- Sin cambios de base de datos: la mediana va en `external_trends.metrics` (`account_median`, `account_posts`).

## 2026-12-15 — Producto: promociones programadas (v78)

- «Enviar promoción» trae «⏰ Programar»: fecha y hora, con accesos rápidos (12 de la noche, 9 de la mañana, 7 de la tarde). Sirve con texto, archivos, filtros y modo prueba.
- Los destinatarios se calculan a la hora del envío: quien escribió en las 24 h anteriores (regla de Meta) y no pidió «No enviar». Se envía por tandas, sin el tope de 200 y sin repetir a nadie.
- Lista «⏰ Programadas» con Cancelar, y el motivo cuando una no se envió. Si el servidor se atrasa más de 1 hora, no se envía.
- `promo_schedules`, `promo_pendientes()`, `promo_programada_reclamar()` y cron `promociones-programadas` (cada minuto). `promociones` suma `programar`, `cancelar` y `{ modo: 'programadas' }`.

## 2026-12-13 — Producto: 🧠 Inteligencia, RFC-006 fases 2 a 8 (v77)

- PO: «continúa con todas las fases». Pestaña nueva **🧠 Inteligencia** (solo administrador y director) con 🎯 Asesor, 📊 Qué funciona, ✨ Marca, 🧠 Auditoría y 🚀 Competencia.
- **Cerebro** (`company_brain`): junta marca, publicaciones, seguidores, hashtags, tendencias emergentes y feed (otra sesión), oportunidades, predictivo, fechas, campañas, calendario, investigación, auditoría, competencia y giro. Calcula sin IA la memoria «qué funciona» (formatos, días, horarios, hashtags) con nivel de evidencia. Se recalcula cada día (cron `inteligencia-diario`).
- **Asesor de Crecimiento**: planes semanal, mensual y trimestral con tareas (prioridad, impacto esperado, **nivel de evidencia** limitado por código a lo que realmente respalda los datos, por qué y en qué se basa). «📅 Llevar al calendario» crea la actividad. Preguntas al Asesor. Plan semanal automático los lunes para quien usa el Asesor. Límites: 6 planes y 20 preguntas al día.
- **Growth Score** (crecimiento, engagement, consistencia, posicionamiento, autoridad e innovación) y **Brand Score** (manual, consistencia, atención a mensajes, engagement contra el giro, identidad visual): calculados con código; un componente sin datos dice «sin datos». Historial diario en `growth_scores`.
- **Auditoría completa** (1 por semana): propuesta de valor, diferenciadores, FODA, arquetipo, 3 buyer personas, pilares, plan de mejora a 90 días y fuentes verificadas.
- **Posicionamiento** (1 por semana): hasta 10 competidores de Instagram; comparativa real con `business_discovery` (seguidores, frecuencia, engagement, share de engagement y de atención, % Reels), mapa cualitativo, oportunidades, nichos, segmentos y análisis por competidor. Depende de Instagram Public Content Access (en revisión de Meta).
- **Tu giro en MAHP** (`industry_benchmark`): agregado anónimo de empresas del mismo giro que aceptaron los términos de comunidad, solo con 5 o más; nunca muestra empresas ni publicaciones.

---

## 2026-12-13 — Producto: modo prueba para promociones

- Cada fila del directorio trae «🧪 Prueba» para marcar contactos de confianza (por dentro, etiqueta `prueba`).
- «Enviar promoción» trae «🧪 Modo prueba»: lista los contactos de prueba con su ventana de 24 h y envía solo a ellos («🧪 Enviar prueba», botón ámbar).
- `promociones` acepta `prueba: true` en `contar` y `enviar`: fuerza la etiqueta `prueba`, no cuenta ni espera los 10 minutos entre envíos reales, y queda como `promocion_prueba` en audit_log y con `filters.prueba` en el historial («🧪 Prueba»).
- Tras la prueba se conservan el texto y los archivos y se apaga el modo prueba para mandar la real.

## 2026-12-13 — Producto: ✨ Analizar marca, RFC-006 fase 1 (v73)

- Nuevo **RFC-006 "MAHP Intelligence OS"**: análisis de la visión del PO (5 módulos + Knowledge Graph + memoria + motor predictivo) contra lo que ya existe, riesgos y 8 fases. Decisiones del PO: nivel de evidencia en lugar de "Confianza %", empezar por Analizar marca, conocimiento entre empresas solo agregado y anónimo, y pestaña "🧠 Inteligencia" solo para administrador y director. El Módulo 4 lo lleva otra sesión (v72).
- **Contenido IA → Marca** tiene el botón **"✨ Analizar marca"**. Claude lee el manual actual, Instagram y Facebook (bio y ficha), publicaciones recientes, base de conocimiento y logo, busca el sitio web y la ficha pública, y propone el manual campo por campo con fuente, por qué y URL verificada. La empresa marca qué guardar; nada se guarda solo.
- Campos nuevos del manual: **sitio web, personalidad, valores, keywords y diferenciadores**. Toda la IA de contenido los usa automáticamente (`textoMarca`).
- Nueva Edge Function **`inteligencia`** (acción `analizar_marca`, en segundo plano), tabla `brand_analyses` y `use_case 'inteligencia'`. Límite: 3 análisis por empresa cada 24 h.

---

## 2026-12-13 — Producto: aprendizaje continuo de hashtags, fase 4 (v76)

- Cada publicación propia madura se guarda por hashtag en `hashtag_post_performance` con industria, reproducciones, me gusta, comentarios, compartidos, guardados, tasa de interacción e índice v40 (ventana de 180 días; cada empresa ve solo las suyas).
- Cron diario `hashtags-aprender` (12:15 UTC, `{ modo: 'aprender' }`): recalcula sin IA ni Instagram el ajuste por resultados propios (±10, desde 3 publicaciones) del score y del Opportunity Score, y gana o pierde la etiqueta 🏆 Alto rendimiento comprobado. Antes solo cambiaba una vez por semana.
- El detalle del hashtag muestra «🧠 Lo usaste en N publicaciones: reproducciones promedio, tasa de interacción e índice».
- Con esto quedan las 4 fases de Hashtag Opportunities + Early Trend Detector.

---

## 2026-12-13 — Producto: motor predictivo de hashtags a 7, 30 y 90 días, fase 3 (v75)

- La probabilidad de crecimiento de cada hashtag medido se calcula a **7, 30 y 90 días** (antes solo 30). 7 y 30 días necesitan 4 semanas de historia; 90 días, 12. Confianza por semanas de historia (7/30: Media ≥ 6, Alta ≥ 8; 90: Media ≥ 16, Alta ≥ 24).
- Cada predicción se guarda por hashtag, semana y horizonte en `hashtag_growth_predictions` (nueva columna `horizonte_dias`, llave `(tag, semana, horizonte_dias)`) y el cron la cierra con la medición real para medir su precisión. La historia que se lee sube de 10 a 26 semanas.
- En el panel: «🔮 Probabilidad de crecimiento: 7 días X % · 30 días Y % · 90 días n/12 sem.».

---

## 2026-12-13 — Producto: Opportunity Feed de hashtags, fase 2 (v74)

- Al medir los hashtags, las publicaciones destacadas que ya entrega Instagram se mandan a la IA (en memoria, sin @, enlaces ni repetidas; hasta 80) para agruparlas por **tema**; la IA solo da tema, palabras clave e idea. El código calcula formato dominante, hashtags del tema, publicaciones analizadas, interacciones promedio, crecimiento (velocidad promedio de los hashtags de donde salieron) y confianza (Alta ≥ 15 publicaciones, Media ≥ 6).
- Se guarda solo el resumen en `hashtag_opportunity_feed` (decisión del PO): nunca textos, cuentas ni enlaces de terceros. Sin gasto extra de cupo de Instagram; una llamada de IA más por corrida con mediciones nuevas.
- En Tendencias externas aparecen las tarjetas «🚀 Oportunidad detectada» con «🔎 Explorar tendencia» (idea, palabras clave y hashtags que abren la página pública del hashtag en Instagram). v73 lo usa otra sesión.

---

## 2026-12-13 — Producto: Hashtag Opportunities + Early Trend Detector, fase 1 (v72)

- PO: buscar oportunidades, no popularidad. Decisiones: Opportunity Score **35 % compatibilidad + 30 % crecimiento + 20 % engagement + 15 % competencia inversa** (sin geografía aparte: si el hashtag nombra la ciudad o el estado suma +10 a la compatibilidad), panel con 4 bloques, feed solo con resumen (fase 2) y análisis solo para el giro de la empresa.
- **Velocidad de tendencia** = crecimiento de publicaciones nuevas en 24 h + crecimiento de interacciones, semana contra semana. Instagram no da vistas por hashtag, así que ese término no existe; si las dos semanas llegan al tope de Meta (50) el crecimiento de publicaciones no se calcula.
- **Competencia** 0–100 en 5 niveles: Muy baja < 20 ≤ Baja < 35 ≤ Media < 60 ≤ Alta < 80 ≤ Extrema. Sigue siendo estimada (Instagram no da el total de publicaciones ni de creadores).
- **Early Trend Detector**: compatibilidad > 75, velocidad > 30 %, competencia < 50 y engagement sobre el promedio de los hashtags medidos del giro. Confianza Alta/Media/Baja según los datos que la sostienen. Cada alerta se guarda en `hashtag_emerging_alerts` (una por hashtag y semana) y avisa al administrador y al director (sin repetir el mismo hashtag en 4 semanas).
- Clasificación del Opportunity Score: 95 🟢 Excelente · 80 🔥 Alta · 65 📈 Media · 50 ⚠️ Vigilar · < 50 ❌ Saturado.
- El panel lateral de Tendencias externas se llama «Hashtag Opportunities» y reemplaza el selector Recomendados | Oportunidades por 4 bloques: 🚀 Oportunidades detectadas (≥ 65), 🚨 Tendencias emergentes, 🏆 Recomendados para el giro y ⚠️ Hashtags saturados.
- El crecimiento necesita dos semanas de mediciones: hasta la corrida semanal del 2026-12-14 el bloque de emergentes queda vacío con su explicación.
- Pendiente: fase 2 (Opportunity Feed), fase 3 (predicción a 7/30/90 días) y fase 4 (más aprendizaje).

---

## 2026-12-11 — Producto: el director con las funciones del administrador (v71)

- PO: el director entra a `empresa.html` (mismo panel del administrador) y puede hacer lo mismo, salvo lo que queda **solo del administrador** y el director ve deshabilitado (🔒): metas de seguidores (antes el director sí las editaba), conectar/reconectar/desconectar/verificar las cuentas de Meta y la cuenta publicitaria, aceptar o retirar los términos de la comunidad y el envío automático de la IA (modo y reanudar la pausa).
- Jerarquía del equipo (en la base, `puede_gestionar_rol`): super_admin → todos; administrador → directores y colaboradores; director → solo colaboradores; colaborador → nadie. Aplica a invitar, cancelar invitaciones y dar de baja/restaurar.
- Se cierra un hueco previo: `apply_invite` reasignaba el rol de una membresía existente; ahora se rechaza invitar el correo de alguien con un rango que no gestionas (`invite_email_gestionable`).
- Abiertas al director: actividades, campañas, Campañas con IA (incluida la investigación), estrategias, KPIs, canales para contar seguidores, evidencias y avances, ajustes de Contenido Maestro, giro y ciudad, probar el asistente, buscar eventos y aprobar ajustes de Oportunidades.
- `directivo.html` sigue siendo el tablero de Desempeño de administrador y director, ahora con enlace "← Panel".

---

## 2026-12-13 — Producto: promociones con imágenes, videos, audios y archivos

- «Enviar promoción» trae «📎 Adjuntar imagen, video, audio o archivo»: hasta 5 por envío, 25 MB cada uno (en Instagram, imágenes hasta 8 MB). El texto es opcional si hay archivos.
- `promociones`: acción `subir` (permiso firmado en `social-media/<empresa>/promociones/`), y `enviar` acepta `adjuntos` (rutas validadas por prefijo, URL firmada por 2 h). A cada contacto se le manda el texto y luego cada archivo con `messaging_type RESPONSE` (nunca etiqueta). Cuenta como enviado si le llegó al menos una parte. Texto y archivos quedan en la bandeja.
- Para no pasar el tiempo límite de la función, el máximo de destinatarios baja con los archivos: 200 solo texto, 100 con 1 archivo, 33 con 5. «¿A cuántos llegará?» lo considera.
- La promoción en curso (texto, archivos, panel abierto) ya no se pierde al cambiar filtros. Sin cambios de base de datos (los adjuntos quedan en `promo_broadcasts.filters`).

## 2026-12-13 — Producto: los desplegables se ven como botones de MAHP

- Pedido del PO: todo lo que despliega una función (Enviar promoción, Directorio, informes, detalles…) ahora tiene un recuadro violeta claro con borde, sombra y efecto al pasar el mouse, y el botón «Mostrar ▾ / Ocultar ▴» en violeta MAHP. Abierto, el borde queda violeta.
- Una sola regla global en `assets/styles.css` (`details > summary`), con una variante compacta para tarjetas y vistas chicas.

## 2026-12-13 — Producto: pestaña «No contestados» en Social Hub

- Nueva pestaña **⏳ No contestados** junto a Facebook e Instagram. Junta ambas redes y muestra las conversaciones cuyo último mensaje es del cliente, incluso las marcadas como resueltas (decisión del PO); si respondió la IA o el equipo, ya cuenta como contestada. Abrir una conversación no la quita de la lista. Respeta el filtro de 20 días y el botón «Ver antiguas».
- El contador se pone en rojo cuando hay pendientes. Cada tarjeta conserva su punto f/i para saber de qué red viene.
- La lista se actualiza sola: al contestar, la conversación sale de la pestaña. Sin cambios de base de datos ni de servidor.

## 2026-12-11 — Producto: editar textos y otra versión del video animado

- La vista previa del video trae «✏️ Editar textos del video»: el texto y el subtexto de cada escena, que se ven al momento y no cuestan. El texto sugerido para publicar ahora se puede editar.
- Nueva acción `editar` en `video-animado`: guarda solo los textos (no fotos, logo ni colores) y los revalida con `validarGuion` o `validarDiseno`.
- «🔄 Otra versión con Claude»: vuelve a escribir el guion con los mismos datos, logo y fotos (y la referencia, si se abrió desde el diálogo), con cambios opcionales.
- Los videos ya grabados tienen «✏️ Editar y volver a grabar».

## 2026-12-11 — Producto: escudos y elementos del evento + logos sin fondo blanco (RFC-005 §15)

- **Decisión del PO:** se quita el bloqueo de «solo nombre y colores». Si el usuario sube escudos, logos o elementos de los equipos, la liga o el evento, Claude (que ya ve las fotos) los pone en el versus (`equipo.escudo` = número de foto, validado) y no los usa como foto de fondo. Riesgo de marca comunicado al PO; la decisión es suya.
- Fondo blanco: `sinFondo()` (animacionRender.js) vuelve transparente el blanco conectado a los bordes del logo y de los escudos al dibujar, sin tocar el blanco interior. Las imágenes ya transparentes o las fotos quedan igual.
- Hasta 6 fotos o escudos por diseño o video (FLUX sigue con un máximo de 4 referencias).

## 2026-12-11 — Producto: congruencia con el evento en imágenes y videos (RFC-005 §14)

Reporte del PO: un video de referencia con banderas de béisbol terminó en una oportunidad de la NBA, el fondo era de fútbol y no salió el logo.
- Claude ahora **ve** las fotos del material ("Foto 0", "Foto 1"…; las de más de 3.5 MB solo se cuentan) en `diseno` y `guion`, y tiene una regla de congruencia: no usa fotos de otro evento, deporte, banderas o equipos que no correspondan a la oportunidad.
- Plantillas nuevas `basquetbol` (duela y aro) y `beisbol` (diamante). `partido` queda solo para fútbol; los otros deportes usan `evento`.
- FLUX sin cambios: a petición del PO se descartó la regla que ataba la imagen al evento (la inspiración se sigue usando libremente).
- Video animado: aviso «No encontramos tu logo» con «⬆️ Subir logo» (se guarda en ⭐ marca como «logo»). Imagen IA muestra un consejo cuando no hay logo.
- Arreglo: los botones de las tarjetas (Grabar video, Descargar, Enviar a Calendario, Agregar a Campaña) no tenían color de texto.

## 2026-12-10 — Producto: video igual a una referencia (RFC-005 §13)

- Reel: botón «📼 Igual a un video de referencia». En el diálogo del video animado, el usuario sube un video o lo elige de la Biblioteca MAHP; el navegador toma 6 escenas a intervalos iguales (JPEG ≤768 px) y `video-animado` (`guion`) se las pasa a Claude como imágenes dentro de `<video_referencia>`.
- Claude copia la estructura, el ritmo, el estilo de los textos, los colores y el cierre, pero con los datos de la oportunidad. Nunca copia logos, marcas ni precios de terceros (regla nueva en `SISTEMA_GUION`; `validarReferencia` acepta hasta 6 JPEG base64 de ≤400 KB).
- «Es mi video: usar sus escenas como fotos» sube hasta 4 escenas a la biblioteca y las usa como fotos del video. El video subido se guarda en la biblioteca si pesa ≤50 MB.
- El selector de la biblioteca ahora también elige videos (`kind: 'video'`). Sin cambios de base de datos.

## 2026-12-10 — Producto: modelo híbrido Claude + fal.ai (RFC-005 §12)

- **Decisión del PO:** Claude hace lo principal (diseño con textos exactos y video animado); fal.ai hace lo complejo. El PO creó la llave y la guardó como secreto `FAL_KEY` en Supabase.
- Panel Imagen IA: «🎨 Diseñar imagen con Claude» como botón principal y «📸 Foto realista con IA (FLUX)» como opción. Las fotos de FLUX tienen «🎨 Poner textos con Claude» (la foto pasa a ser la foto del diseño), «✏️ Ajustar» y «🎬 Animar con Kling».
- Reel y vista Imágenes y videos: vuelve «🎬 Video realista con Kling». La barra muestra el costo de Claude y la cuota mensual de fal (fotos y videos Kling).
- Sin cambios de servidor ni de base de datos.

## 2026-12-10 — Producto: imágenes diseñadas por Claude, sin fal.ai (RFC-005 §11)

- **Decisión del PO:** las imágenes y los videos se hacen con Claude (el modelo del motor) + render en el navegador; no se usa fal.ai.
- `video-animado` suma la acción `diseno`: Claude devuelve un diseño JSON (plantilla, título, destacado, versus, banner, CTA, colores, uso del logo y las fotos) para 1080×1080, 1080×1350 o 1080×1920. Comparte el límite de 20 por día con los videos animados y se cobra al presupuesto de IA (~US$0.10). `guardar` acepta también PNG/JPEG.
- Nuevo `js/shared/disenoRender.js`: dibuja el diseño en un canvas con el logo y las fotos reales y lo exporta en PNG.
- Panel Imagen IA: botón «🎨 Diseñar imagen con Claude», «Dirección creativa» editable, «Fotos y logo»; vista previa con «Guardar en biblioteca» y «Otra versión».
- Se quitan de la interfaz Kling, «Ajustar», «Usar para video» y la cuota de fal. Las funciones `generate-image`, `generate-video` y `media-webhook` siguen desplegadas pero sin uso (pendiente decidir si se borran).
- Sin cambios de base de datos (usa `media_generations.guion` de v70).

## 2026-12-10 — Producto: Contenido IA genera imágenes y videos reales (v69–v70, RFC-005)

- **Imágenes reales** con FLUX.1 Kontext [pro] vía fal.ai.
  - En Imagen IA, cada tamaño (1080×1080, 1080×1350, 1080×1920) tiene **✨ Generar imagen** en lugar de «Copiar prompt»; el prompt queda en «Ver detalles».
  - **Inspiración:** Ninguna, Biblioteca MAHP (hasta 4) o Subir archivo (PNG, JPG o WEBP, máx. 10 MB).
  - Lo de la ⭐ Biblioteca de marca se reproduce fiel; lo demás se usa solo como estilo (R11).
- **Video realista** con Kling 2.6 Pro sin audio (fal.ai), de 5 o 10 s, a partir de una imagen.
- **Video animado con Claude**: Claude escribe el guion de escenas; el navegador lo dibuja con el logo y las fotos de la marca y lo graba (MP4 o WebM). Cuesta ~US$0.15 y no usa la cuota de Kling.
- **Galería** con Descargar (recorta al tamaño exacto), Regenerar, Ajustar, Usar para video, Enviar a Calendario y Agregar a Campaña. Se actualiza sola por Realtime y avisa con una notificación.
- **Vista nueva «Imágenes y videos»** en Contenido IA: Crear, Biblioteca de marca y Mis generaciones (historial con filtros).
- **Cuota mensual por empresa:** 60 imágenes y 10 videos; solo el super admin la cambia. Si una generación falla, la cuota se devuelve.
- **Colaboradores:** ahora tienen la pestaña Contenido IA (PO 2026-12-10).
- **Seguridad:** `FAL_KEY` y `MEDIA_WEBHOOK_SECRET` viven solo en los secrets de Supabase. El webhook valida un token HMAC propio y la firma Ed25519 de fal.ai. Un barrido cada 5 min recupera los resultados sin webhook.

## 2026-12-10 — Producto: 🔥 Oportunidades IA se mueve a Contenido IA

- La sección sale de Calendario › Inspiración › Contenido Predictivo y queda como vista **🔥 Oportunidades** dentro de la pestaña Contenido IA, junto a Biblioteca, Acciones y Agente (pedido del PO).
- Las fechas siguen saliendo de "⏰ Próximas fechas" de Contenido Predictivo. Sin cambios en la base de datos ni en la función.

## 2026-12-09 — Producto: Motor de Oportunidades IA, fases 3–12 (v68)

- Nueva sección **🔥 Oportunidades IA**, en Calendario › Inspiración › Contenido Predictivo.
  - Tarjetas con evento, fecha, categoría, prioridad, motivo y tipo; top 3 del día; filtros, búsqueda, orden y paginación.
  - "¿Por qué esta prioridad?" con los 9 factores.
- **Detección automática** con 8 disparadores:
  - fecha nueva y fecha próxima (ventana configurable, 15 días por omisión);
  - campaña creada o actualizada;
  - imagen o video de inspiración;
  - "Buscar oportunidades";
  - contenido publicado.
  - Funciona con cola, deduplicación, debounce, reintentos y límites por empresa.
- **Prioridad explicada** (no es probabilidad):
  - afinidad con la marca y con campañas, rendimiento, estacionalidad, tendencia, interacción, campañas similares e historial con eventos parecidos;
  - conversión queda "sin datos" hasta tener una fuente.
- **Propuestas con IA** para Facebook, Instagram, Story, Reel e Imagen IA (prompts 1080×1080, ×1350 y ×1920).
  - Usan la marca, la campaña afín, los prompts que funcionaron (búsqueda de texto completo) y las referencias visuales analizadas (los videos, por fotogramas).
  - También aparecen en el historial de Contenido IA.
- **Flujo de decisión:**
  - aprobar o rechazar con motivo y editar;
  - programar (crea la actividad en el calendario);
  - marcar publicada (liga la publicación de Meta y mide el resultado a las 48 h y a los 7 días);
  - cada decisión queda en la bitácora.
- **Aprendizaje:** cada semana el motor propone ajustes de pesos con evidencia y el administrador los aprueba. Lo aprobado y los motivos de rechazo mejoran la siguiente generación.
- **SQL v68:** configuración, disparadores, cola, métricas, crons y presupuesto de IA `oportunidades`.
- Decisiones del PO (2026-12-10): las propuestas se generan solo a pedido y el límite es de 10 paquetes al día por empresa.

## 2026-12-09 — Producto: Motor de Oportunidades IA, fases 1 y 2 (v67)

- RFC-004: análisis de arquitectura (Fase 1). El PO decidió construirlo como capa sobre Predictivo; publicar vía calendario + aprobación; presentar el score como prioridad explicada; usar búsqueda de texto en Postgres; y que una persona apruebe los ajustes de pesos.
- Fase 2, modelo de datos (`supabase_schema_v67.sql`, aplicado): 10 tablas nuevas (oportunidad, scores, análisis, fórmulas, propuestas, archivos, top 3, cola de eventos, análisis visual y resultado de prompts) y 3 columnas en tablas de Contenido IA.
- Dominio puro en `_shared/ai/oportunidades.ts`: categorías, estados y su máquina de transiciones, value objects (score, pesos, `event_key`) y eventos de dominio con deduplicación, *debounce* y reintentos. 7 pruebas.
- Sin cambios visibles todavía: la sección 🔥 Oportunidades IA llega en la Fase 9.

## 2026-12-09 — Producto: objetivo escrito en Sugerencias de campañas

- PO: además de los 10 objetivos del motor, el negocio puede elegir **✍️ Escribir mi objetivo…** y poner uno específico (p. ej. "llenar el local los martes", "más reseñas en Google").
- El motor de estrategias usa el objetivo más cercano a lo escrito (`objetivoDeTexto` en `_shared/ai/estrategias.ts`, por palabras clave; si no reconoce ninguna, ventas) y la IA recibe el texto exacto en `<objetivo_especifico>`: todas las ideas deben perseguirlo.
- En giros sin motor (no son de alimentos) aparece el campo "Objetivo específico (opcional)".

---

## 2026-12-09 — Producto: hora de las fechas por tema (v66)

- PO: en "Próximas fechas" se muestra la hora en que se realiza cada fecha encontrada por tema (🕒 20:00 h).
- La IA trae la hora SOLO si una página la dice, con su zona horaria; el código la convierte a la hora local de la empresa según su estado (p. ej. Baja California → Tijuana). Un evento mundial sin zona no muestra hora.
- Las fechas guardadas antes de v66 buscan su hora una sola vez, en segundo plano, al abrir la pantalla (acción `completar_horas`).

---

## 2026-12-09 — Producto: Contenido IA, Centro de Operaciones de Contenido (v65)

- PO: la octava pestaña pasa a ser **Contenido IA**, con stack actual, prompts primero y reutilizando campañas y base de conocimiento (`docs/MODULO-CONTENIDO-IA.md`).
- **Biblioteca:** subida drag & drop (hasta 50 MB), carpetas, tags, búsqueda, filtros, cuadrícula o lista, versiones, papelera, uso de almacenamiento y análisis de imágenes y PDF con IA.
- **Centro de acciones y Constructor inteligente:** 12 flujos guiados (video, mejorar imagen, copy, post, campaña con el motor RSIS, email, SEO, prompts para Midjourney, Runway y Veo, presentación, landing). Devuelven secciones estructuradas, CTA y hashtags; se guardan en la biblioteca, se asignan a una campaña o se llevan al calendario.
- **Agente de contenido:** chat con herramientas sobre la biblioteca, las campañas y el mejor contenido de Meta. Propone borradores; el usuario decide si los guarda.
- **Centro de campañas** (materiales, piezas, calendario y métricas Meta por campaña) y **Contexto de marca** (`brand_profiles`), que todas las generaciones usan.
- Base de datos: `supabase_schema_v65.sql` (todas las tablas del módulo, bucket `contenido-ia` y `use_case` `contenido_ia`). Edge Function nueva: `contenido-ia`. Pruebas: `contenidoIA_test.ts` (9).
- Pendiente (F5 del diseño): modo oscuro para toda la app.

## 2026-12-09 — Producto: fechas automáticas filtradas por giro (v64)

- PO: las fechas automáticas de "Próximas fechas" (calendario nacional y de la ciudad) se filtran por el giro del negocio.
- En la corrida diaria, la IA califica cada fecha para el giro (alta / media / baja + por qué). Se guarda en `event_industry_relevance` y se reutiliza: cada fecha se califica una sola vez por giro.
- Las de relevancia baja no se borran: quedan agrupadas en "Mostrar N fechas que no aplican a tu giro". Cada fecha automática tiene su "¿Por qué?".
- Si la IA falla, las fechas se muestran como antes (sin filtrar). Sin giro elegido, tampoco se filtra.

---

## 2026-12-09 — Barra de pestañas reordenada y pestaña Contenido (producto)

- `empresa.html`: la barra inferior queda en el orden Resumen, Estrategias, Campañas, Equipo, Calendario, Redes sociales, Social Hub, Contenido (decisión del PO).
- Nueva pestaña **Contenido** (`#tab-contenido`), por ahora vacía: su contenido está en diseño. Contenido maestro se queda en Redes sociales.

## 2026-12-09 — Producto: 🔎 fechas por tema en "Próximas fechas" (v63)

- En el cuadro "Próximas fechas" de Contenido Predictivo, el admin o director escribe un tema libre (deportes, moda…) y la IA busca con **búsqueda web real** (la misma herramienta que ya usan los eventos por ciudad) fechas de los próximos 60 días relacionadas, a nivel mundial, priorizadas por el giro y la ciudad.
- Cada fecha lleva la URL de la página que la confirma (se descartan las que no salieron de la búsqueda), "Por confirmar" si la fecha no es exacta, alcance y un "¿Por qué?" desplegable.
- Se mezclan en la misma lista que las fechas automáticas, ordenadas por días, con su etiqueta 🔎 tema y el mismo "Ocultar". Las búsquedas anteriores se conservan hasta ocultarlas o hasta que pasan.
- Límite: 10 búsquedas al día por empresa; repetir un tema en menos de 24 h no vuelve a cobrar. Acción `buscar_tema` en la función `predictivo`; tablas `company_topic_events` y `company_topic_searches`, RPC `hide_topic_event` (ver DATABASE.md).
- Revisión del código: las fechas automáticas **no** se filtran por giro (solo nacionales + ciudad, menos las ocultas); la búsqueda por tema sí usa el giro.

---

## 2026-12-09 — Producto: 🧭 Motor de estrategias para restaurantes en Campañas con IA (v62)

- Basado en el **Restaurant Strategic Intelligence System** (investigación del PO, 2026-12-09). Módulo nuevo y probado `_shared/ai/estrategias.ts`: biblioteca de 30 estrategias (RS-01…RS-30), matriz objetivo × presupuesto, modificadores por tipo de restaurante, candado de reputación y puntuación 0–100 (S = 0.30·O + 0.15·T + 0.15·F + 0.15·M + 0.15·E + 0.10·N − R).
- Aplica a restaurantes, cafeterías y bares (y a "Otro" cuando la categoría escrita es de alimentos: taquería, mariscos, dark kitchen…). Para otros giros las sugerencias siguen igual que en v61.
- La página pide **Objetivo** y **Presupuesto** (opcionales: sin elegir, ventas / bajo). El motor elige las 3 mejores estrategias según giro, quincena, eventos de los próximos 7–42 días y temporada baja (enero y septiembre, estimación), y la IA construye al menos 2 ideas sobre ellas. La insignia 🧭 muestra estrategia y puntuación (las pone el código, no la IA); al pasar el cursor se ven las razones. El prompt estratégico recibe la ficha de la estrategia.
- Regla nueva para la IA: nunca proponer reseñas a cambio de regalos o descuentos.
- Pendiente: reseñas de Google Maps (activan el candado: menos de 4.3 estrellas o 100 reseñas → primero el motor de reseñas y sin tráfico pagado) e historial de resultados por estrategia (factores E y N hoy son fijos: 50 y 100). Sin cambios de esquema.

---

## 2026-12-09 — Producto: idioma del informe de investigación (Campañas con IA)

- PO: el informe va completo en el idioma de origen de la empresa. Hoy todas las empresas son de México (la ubicación solo admite estados de México), así que es **español de México**; `idiomaDeEmpresa()` en `_shared/ai/campaniasIA.ts` es el punto para agregar otros países.
- Las citas de fuentes en inglés se traducen. Cada sección nueva se revisa (`lineasEnIngles`) y, si quedó texto en inglés, se hace una pasada de traducción que debe conservar las mismas URL; si falla, se queda el original.
- PO: los términos en inglés sin traducción habitual (engagement, reels, storytelling…) se dejan igual y se marcan `++así++`; la página los muestra **subrayados**. En las sugerencias y el prompt (texto plano) van sin marca.
- Informes hechos antes de esta regla: botón **🌐 Traducir al español** (acción `traducir` de `campanas-ia`, en segundo plano, solo secciones sin revisar). Los títulos de las fuentes se dejan como los publicó cada medio.

---

## 2026-12-09 — Producto: 📊 Investigación de mercado para Campañas con IA (v61)

- Las sugerencias de campaña ahora salen de una **investigación de mercado** basada en el prompt del PO, adaptada al giro (o categoría escrita) y la ciudad de cada empresa: panorama, campañas exitosas, comparativa por canal, ROI, estrategias por objetivo, tendencias del año siguiente, aplicación local (presupuestos, calendario de 90 días, ejemplos) y conclusiones con rankings.
- **Búsqueda web con fuentes obligatorias** (PO 3a): los enlaces que no devolvió la búsqueda se convierten en "(estimación)"; cada sección muestra sus fuentes verificadas.
- **Por pasos en segundo plano** (8 secciones + resumen), con barra de avance; si se atora más de 6 min se puede reanudar. No vence y se puede renovar una vez cada 30 días (PO). El informe completo se ve en un panel desplegable (PO 1a).
- Las tarjetas de sugerencia muestran canal, lugar en los rankings de efectividad y ROI y la fuente; esos datos los pone el código desde la investigación, no la IA. El prompt estratégico también usa la investigación.
- Esquema: tabla `campaign_research` (ver DATABASE.md). Costo estimado por investigación: ~US$1–3 del presupuesto de IA de la empresa.

---

## 2026-12-09 — Producto: ✨ Campañas con IA (v60)

- En **Campañas** (solo `empresa.html`: company_admin y super_admin, los que crean campañas), arriba de "Nueva campaña":
  - **Sugerencias de campañas con IA**: 3 a 5 ideas según el giro (o la categoría escrita con "Otro"), la ciudad, la fecha, los eventos de los próximos 60 días, la "Información para la IA" y sin repetir campañas existentes. Se elige una (radio).
  - **Prompt estratégico de la campaña**: documento Markdown con la estructura del PO (encabezado + 7 secciones: identidad, seis motores, puntuación, ciclo operativo, comandos, reglas inquebrantables, resultado esperado). Editable; **Usar este prompt** lo copia a Objetivo (y el nombre, si está vacío). Nada se guarda hasta "Crear campaña".
- Edge Function nueva **`campanas-ia`** (acciones `sugerir` y `prompt`), mismo patrón del motor de IA: Claude con el modelo y presupuesto de la empresa (`use_case` 'campanas'). Valida la estructura del prompt y pide una corrección si falta una sección. Sin cambios de esquema.

---

## 2026-12-08 — Producto: 🚀 Hashtag Opportunities (v59, RFC-003 §8)

- Selector **Recomendados | Oportunidades** en el panel de hashtags. Oportunidades ordena por **Opportunity Score** (compatibilidad 35 %, crecimiento 25 %, engagement promedio 20 %, ciudad 10 %, competencia inversa 10 %): prioriza hashtags compatibles que crecen y aún no están saturados.
- **Competencia estimada** (Instagram no da el total de publicaciones): publicaciones nuevas en 24 h + interacciones necesarias para entrar a las destacadas.
- **Etiquetas**: 🏆 Alto rendimiento comprobado (decisión del PO en lugar de "Alta Conversión"), 🚀 Oportunidad Emergente, 🔥 Tendencia Acelerada, 📈 Crecimiento Constante, ⚠️ Saturado, ❌ Sobreutilizado; filtro por etiqueta.
- **Micro nichos**: grupo nuevo de la IA, con prioridad al medir.
- **Seguimiento semanal** (hasta 8 de 14 mediciones) para tener crecimiento; **probabilidad de crecimiento a 30 días** con confianza, desde 4 semanas de historia. Las predicciones se guardan y se comparan con lo que pasó.

---

## 2026-12-08 — Producto: 🏷️ giro "Otro" con categoría escrita (v58)

- Al elegir **Otro** como giro del negocio aparece un campo para escribir la categoría (p. ej. "Veterinaria"); se guarda con el botón o Enter.
- **✏️ Cambiar giro** en el panel de hashtags y **Cambiar** en Contenido Predictivo (company_admin y super_admin): antes el selector solo aparecía mientras no había giro.
- La IA usa la categoría escrita en hashtags, Contenido Predictivo y las versiones adaptadas de Inspiración.
- Con giro "Otro" no se compara con negocios de la red ni se usa el aprendizaje por industria: las categorías escritas no son comparables entre sí.
- Esquema: `companies.industry_other`, `hashtag_runs.industry_other`, `set_company_industry(..., p_other)` (ver DATABASE.md).

---

## 2026-12-08 — Producto: #️⃣ motor inteligente de hashtags (v57, RFC-003 §7)

- **Decisiones del PO:** clasificación 95/80/65/50 (antes 90/75/60/40); giros nuevos Bar y Hotel.
- **[DB]** `supabase_schema_v57.sql`: `companies.industry` admite `bar` y `hotel`; `hashtag_metrics.coocurrentes`; `hashtag_metrics_history` (foto semanal); `hashtag_industry_performance` (aprendizaje por industria, ≥ 3 negocios, solo service role); `hashtag_recommendations` con `grupo`, `compatibilidad`, `crecimiento`, `nivel_tendencia`, `viral_n`.
- **Función `hashtags`:** antes de recomendar analiza el contenido viral relacionado (tendencias externas y co-ocurrencias en las destacadas); la IA propone en cinco grupos; el código calcula compatibilidad (semántica 50 + industria 20 + cuentas similares 15 + engagement 15), crecimiento semana a semana, "Emergentes" (+25 %) y el aprendizaje por industria (`_shared/ai/hashtags.ts`, 14 pruebas).
- **UI:** grupos Industria, Complementarios, Tendencias del momento, Estacionales, Geográficos y Emergentes con su conteo; tarjetas con 🔥, compatibilidad %, nivel de tendencia con crecimiento, interacciones y Agregar; "¿Por qué?" desglosa compatibilidad y score. Bar y Hotel en el selector de giro.
- Instagram sigue sin dar vistas ni el total de publicaciones de un hashtag: no se muestran.

## 2026-12-08 — Producto: hasta 20 fuentes de tendencias (v56)

- **Pedido del PO:** seguir al menos 20 fuentes (antes 8).
- **[DB]** `supabase_schema_v56.sql`: el trigger `trend_sources_limite` permite 20 fuentes por empresa, de ellas máximo 5 búsquedas de YouTube (cada búsqueda gasta 100 de las 10 000 unidades diarias que comparte la plataforma).
- **Función `tendencias`:** consulta las fuentes de 4 en 4 para que la actualización diaria no pase de 150 s.
- **UI:** contador "N de 20 fuentes", aviso del límite semanal de Meta (30 hashtags distintos por cuenta), 20 tendencias visibles (antes 10); "+ Agregar" del panel de hashtags explica qué hacer cuando ya no caben más fuentes, en vez de quedar deshabilitado sin aviso.

## 2026-12-08 — Producto: #️⃣ Hashtags recomendados (v55, RFC-003)

- **Decisiones del PO:** los 6 puntos de RFC-003; sin scraping (vistas → interacciones); la medición pública de cada hashtag se comparte entre empresas.
- **[DB]** `supabase_schema_v55.sql`: `hashtag_metrics` (medición por hashtag, 7 días), `hashtag_queries` (cuota de Meta por cuenta, solo service role), `hashtag_recommendations`, `hashtag_runs` (con `aviso` aparte de `error`) y cron `hashtags-semanal` (lunes 13–18 UTC, cada hora).
- **Función nueva `hashtags`** (`--no-verify-jwt`): la IA propone tres capas → se miden con la búsqueda oficial de Instagram los ~10 más relevantes sin pasar 30 hashtags por cuenta en 7 días → el código calcula el score 40/30/20/10 + aprendizaje propio ±10 (`_shared/ai/hashtags.ts`, 12 pruebas).
- **UI:** panel lateral en Inspiración → 🔥 Tendencias externas, con filtro por capa, score y categoría, interacciones por publicación destacada, relevancia, "¿Por qué?" con el desglose y "+ Agregar" (como fuente, máximo 8). La pestaña ahora usa todo el ancho. Al elegir el giro se calculan solos.

## 2026-12-08 — Producto: identidad visual de MAHP, fase 2 (app más didáctica)

- **Guía en cada sección** de los 4 paneles: tarjeta "¿Para qué sirve…?" con una explicación corta y qué se puede hacer ahí. Se cierra con "Entendido" y se reabre con "❔ ¿Para qué sirve esta sección?" (se recuerda por usuario en el navegador).
- **🚀 Primeros pasos** en el Resumen del panel de empresa: conectar Facebook e Instagram, enseñarle el negocio a la IA, invitar al equipo, crear la primera campaña y programar la primera actividad. Se calculan con los datos reales; cada paso tiene un botón "Ir" a su pestaña y una barra de avance con el degradado de la marca. Se oculta al completar todo o con "Ocultar".
- **Pantallas vacías que explican qué hacer** en conversaciones, campañas, actividad reciente, tareas del colaborador, estrategias, colaboradores e historial.
- Módulo nuevo `js/shared/guiaSecciones.js` (`MODULOS.md` §24). Sin cambios en la base de datos ni en nombres de botones.

## 2026-12-08 — Producto: identidad visual de MAHP, fase 1 (logo, nombre y colores)

- **Logo:** `assets/mahp-mark.svg` (símbolo del logo, flecha con degradado) en la barra superior de los 4 paneles ("MAHP | empresa"), en el login, en la landing, en el aviso de privacidad y en la simulación de instalación. Sustituye a los emojis 🏢 🛠️ ✅ 📊 📅. Favicon nuevo con el símbolo sobre el fondo oscuro de la marca.
- **Nombre:** el login decía "Plan Integral de Marketing y Operaciones"; ahora "MAHP · Marketing Activity Hub Pro". Pestañas del navegador: "… – MAHP".
- **Colores** (los del logo): el acento índigo `#6366F1` pasa al morado `#7C3AED` en toda la app, la landing y los JS (mismos papeles, solo otro tono; verde/ámbar/rojo siguen solo para estados). Barra superior y login con el fondo del logo `#2A2E38` y una línea con el degradado azul → morado → rosa → naranja. Botón de iniciar sesión y el principal de la landing con degradado. Tokens nuevos en `04A-DESIGN-TOKENS.md` §1.
- Sin cambios de textos de botones ni de navegación (la revisión de Meta sigue en curso y sus instrucciones citan esos nombres).
- Siguiente: fase 2, app más didáctica (explicación por sección, pantallas vacías que dicen qué hacer, guía de primeros pasos).

## 2026-12-07 — Producto: 🔮 Calendario predictivo (v54, RFC-001 fase B)

- **[DB]** `supabase_schema_v54.sql`:
  - RPC `predictive_claim_run()` (solo service role): toma una corrida de calendario en cola o a medias con `FOR UPDATE SKIP LOCKED` y un candado de 3 minutos en `progress.lock_until`;
  - cron `predictivo-worker` cada minuto (solo llama si hay cola) y `predictivo-semanal` los domingos 12:00 UTC (6 am del centro de México).
- **Función `predictivo`:**
  - acción `calendario` (admin/director; semana, quincena o mes; inicia el lunes siguiente o en la fecha elegida; máximo 3 al día): solo encola y arranca el worker en segundo plano;
  - worker por pasos que guarda su avance: **candidatos** (una llamada a la IA por bloque de 7 días, con el plan de días, eventos, cuotas de objetivo y el experimento) → **asignar** (código: idea × día, sin repetir tema en días seguidos, ≤ 60 % del mismo formato, ventanas de eventos, cuotas de objetivo; hora habitual de la empresa o la franja del experimento) → **detalle** (guiones de la primera semana; los demás se escriben al abrirlos);
  - con generación automática, admin y director reciben una notificación cuando el calendario está listo o si falló;
  - `aceptar` crea las actividades en lote, con responsable opcional; `regenerar_dia` cambia la pieza de un día por otra candidata del mismo bloque, sin volver a llamar a la IA;
  - el guion incluye **recursos necesarios**.
- **Un experimento por semana** (`_shared/ai/calendario.ts`, pruebas 168/168): rota entre gancho, franja horaria y CTA; 2 piezas con la opción A y 2 con la B en el formato principal; se marcan con 🧪.
- **Mezcla de objetivos:** sale del objetivo de la campaña activa; sin campaña, 3 engagement · 2 mensajes · 1 alcance · 1 comunidad por semana.
- **Pestaña Calendario** (admin y director): tarjeta "🔮 Calendario predictivo" con periodo, fecha de inicio, ajustes (publicaciones por día, generación automática los domingos), avance en vivo, aviso de score orientativo, aviso del experimento, piezas por día con hora, red, objetivo, score y confianza (🟢🟡🟠🔴), guion con porqué, "Otra idea", descartar, responsable y "Aceptar seleccionadas / todo".
- **C6:** el nivel "bajo" del score pasa de 🔴 a ⚪, para que 🔴 solo signifique confianza experimental.

## 2026-12-07 — Producto: compuerta de señal del Contenido Predictivo (RFC-001 §16.13)

- **Laboratorio con los datos reales** (exportados en solo lectura; validación temporal): ninguna señal disponible (tema, gancho, CTA, día, franja horaria, promo, precio, personas, largo del texto, hashtags, red, formato, tendencia reciente) le gana a decir siempre 50 por más de 1.5 puntos. El modelo combinado empeora en la empresa 1 (−3.4).
- **`senalModelo()`** (`_shared/ai/medicion.ts`, pruebas 158/158): hay señal solo con ≥ 30 piezas validadas y ≥ 1 punto de ganancia.
- **Sin señal:** la corrida diaria marca todas las ideas como *experimentales* y guarda `summary.senal`; la pestaña muestra el aviso "el score todavía es orientativo" con las dos cifras, aplica la misma confianza a corridas anteriores y muestra "≈ azar" en las probabilidades cuyo Brier retroactivo no baja de 0.23.
- **Fase B replanteada** en el RFC: el calendario aporta planeación y aprendizaje; el score solo desempata mientras la compuerta esté cerrada.

## 2026-12-05 — Producto: 🎯 medición del Contenido Predictivo (v53, RFC-001 fase A)

- **Decisiones del PO:** C1–C8 de RFC-001 §16.10 aprobadas; C8 = medición primero.
- **[DB]** `supabase_schema_v53.sql`:
  - `predictive_runs` admite `kind` (`diario` / `calendario`), horizonte, periodo, paso y avance; la corrida diaria sigue siendo única por día (índice parcial);
  - `predictive_ideas` agrega fecha, hora, objetivo, recursos e intervalo, para la fase B;
  - `actividades.predictive_idea_id`, con las ideas ya enviadas vinculadas;
  - `predictive_outcomes` guarda la predicción congelada, el resultado, la similitud, las candidatas y el estado del seguimiento;
  - `predictive_settings` (admin/director);
  - RPC `get_predictive_accuracy`;
  - cron `predictivo-evaluar` (10:30 UTC) y `predictivo-ajustar` (11:00 UTC).
- **Motor (`_shared/ai/medicion.ts`):**
  - emparejar idea ↔ publicación: misma red, formato compatible, ventana del día anterior a dos días después, similitud de trigramas; automático solo si es claro (≥ 0.35 y 0.1 sobre la segunda), si no, sugerido;
  - precisión = 100 − |predicho − real a 7 días|; Brier por métrica;
  - **validación retroactiva**: cada publicación pasada se predice solo con las anteriores, para dar una precisión estimada desde hoy y sugerir el encogimiento `k` (no se aplica todavía: fase C).
  - Pruebas 157/157.
- **Edge Function `predictivo`:** modos `evaluar` y `ajustar`, y acción `confirmar_publicacion` (elegir la publicación o marcar "no se publicó"). El índice real usa la misma fórmula y el mismo grupo que Contenido maestro.
- **UI:**
  - bloque **🎯 Precisión y seguimiento** en la pestaña 🔮: precisión real (desde 5 piezas), precisión estimada con el historial y honestidad de las probabilidades; estado de cada idea enviada al calendario, con "¿Es esta la publicación?" y selector manual;
  - tarjeta **🎯 Predictive Accuracy** en el resumen del dashboard.
- **Referencia honesta (mismo día):** la primera validación retroactiva dio 81 % y 77 % de precisión, pero con un error medio de 19.4 y 23.2 puntos; decir siempre 50 se equivoca unos 25. Las probabilidades salieron con Brier de 0.23–0.28 (decir siempre 50 % da 0.25). Ahora la validación guarda `mae_base` y la pestaña y el dashboard muestran el error junto al de adivinar, y dicen cuándo las probabilidades aún no ayudan.

## 2026-12-05 — Documentación: RFC-001 Predictive Calendar revisado (§16)

- Se cruza RFC-001 con lo construido en v52: el motor, los eventos con fuente, las features y las emergentes ya existen; faltan el calendario de 7/15/30 días (hora, objetivo, recursos), el emparejamiento idea ↔ publicación, la medición, la Predictive Accuracy y el ajuste del modelo.
- Datos de las dos primeras corridas reales: scores comprimidos entre 43 y 59 por tener 3 de 6 componentes sin datos; costo de $0.002–0.004 por corrida.
- Propuestas nuevas: migración v53, cola con *worker*, matriz idea × día, hora por franja, validación retroactiva para tener precisión estimada desde el primer día, ajuste de pesos acotado a ±50 % de los del PO. Decisiones C1–C8 pendientes del PO.

## 2026-12-05 — Producto: 🔮 Contenido Predictivo, fases 0+1 (v52, RFC-002)

- **Decisiones del PO:** P1–P8 de `RFC-002-CONTENIDO-PREDICTIVO.md` aprobadas ("apruebo las 8"): probabilidades relativas a la mediana propia; ciudad y estado capturados por el administrador; eventos locales por búsqueda web y siempre con fuente; mensajes y conversión como aproximaciones marcadas con *; TikTok, Facebook externo y audios fuera de alcance; pesos del PO como punto de partida; generan y deciden admin/director, todos ven.
- **[DB]** `supabase_schema_v52.sql`: `companies.city/state` + `set_company_location`; `calendar_events` (nacionales sembrados dic 2026–dic 2027; locales solo con `source_url`), `company_event_hidden`, `content_features`, `trend_snapshots`, `predictive_runs`, `predictive_ideas`, `predictive_outcomes` y `predictive_model_params` (fase 2); caso de uso `predictivo` en `ai_usage`; `ai_settle` acepta `p_extra_cost_usd` (costo de búsquedas web). Cron: etiquetado cada hora, corrida diaria 5:30 am (hora del centro) con reintento, eventos locales los sábados.
- **Motor (`_shared/ai/predictivo.ts`):** taxonomía cerrada, efectos con encogimiento (empirical Bayes), sub-scores de industria, historial, tendencias, temporada, local y aceleración, combinación con los pesos del PO (se reparten si falta un componente; tope de +8 a señales externas sin historial), confianza, probabilidades Beta-Binomial, Top 20 con diversidad y 2 ideas de exploración, emergentes, alertas y razones. La IA solo propone y redacta; **todas las cifras salen del código**. Validadores rechazan cifras sin fuente, duplicados y eventos inventados. Pruebas 145/145.
- **IA (`_shared/ai/anthropic.ts`):** soporte de búsqueda web (ubicación aproximada MX, continuación de `pause_turn`, fuentes y número de búsquedas devueltas).
- **Edge Function `predictivo`:** modos de cron (`features`, `diario`, `contexto`) y acciones `generar`, `detalle`, `publicar` (crea la actividad en el calendario), `descartar` y `contexto`. `tendencias` guarda una foto diaria en `trend_snapshots` para medir aceleración.
- **UI:** Inspiración ahora tiene pestañas (🏆 Lo Mejor de MAHP · 🔥 Tendencias externas · 🔮 Contenido Predictivo, la última abre por defecto y se recuerda). La nueva pestaña (`js/shared/predictivo.js`) muestra ⭐ *Publica esto mañana* con guion completo, Top 20 con score por color e icono, confianza, 5 probabilidades, filtros por red y formato, "¿por qué?" con barras de los 6 componentes, 🚀 emergentes, ⏰ próximas fechas (ocultables), 📈 evolución del score y captura de ciudad/giro.

## 2026-12-03 — Producto: quitar tendencias y títulos en español (v51)

- **Contexto:** los hashtags de Instagram son mundiales; en La Casa del Centro el top traía publicaciones en hindi, árabe, portugués e inglés y otras sin relación con el giro (hashtags genéricos como `#virals`).
- **[DB]** `supabase_schema_v51.sql`: `external_trends.hidden_at`, `hidden_by`, `title_es` e índice de visibles. Se **oculta** en vez de borrar: borrada, la actualización diaria la volvería a traer mientras siga en el hashtag. El navegador sigue sin escritura en la tabla.
- **Edge Function `tendencias`:** acción `ocultar` (administrador o director) y `traducir` (cualquier miembro; solo las que aún no tienen traducción). Al actualizar (cron diario o ↻) traduce en lote hasta 40 títulos pendientes, una sola vez por tendencia, cobrado a la IA de la empresa (caso `inspiracion`). `_shared/ai/tendencias.ts`: `SISTEMA_TRADUCCION`, `ESQUEMA_TRADUCCION`, `entradaTraduccion` (texto como dato, etiquetas escapadas), `validarTraducciones` (solo ids pedidos, sin vacíos ni duplicados, tamaño acotado). Pruebas 125/125.
- **UI (`js/shared/inspiracion.js`):** botón **🗑️ Quitar** en cada tendencia (con confirmación; solo administrador o director); el título se muestra en español con "Ver texto original"; la lista excluye las ocultas y al abrir se traducen las que falten.

## 2026-12-03 — UX: chat de Social Hub más visual y menú ＋ (imagen, archivo, audio)

- **Chat:** fondo con textura suave, burbujas con sombra y esquina de "cola", el texto conserva saltos de línea, píldoras de día ("Hoy", "Ayer", "23 nov") entre mensajes de días distintos y solo la hora en cada burbuja; las respuestas de la IA llevan la etiqueta "✨ Respondió la IA". En celular se ocultan los avatares para dar más ancho.
- **Menú ＋** (reemplaza al 📎): *Subir imagen o video*, *Subir archivo* (PDF, Office, texto, audio) y *Grabar audio*. Pegar una imagen con Ctrl+V sigue funcionando.
- **Botón 🎤 visible** junto a *Enviar* para grabar audio sin abrir el menú (dentro del ＋ no se encontraba fácilmente).
- **Grabar audio:** barra roja con tiempo, *Cancelar* y *Detener y adjuntar* (máx. 5 min). Se convierte en el navegador a WAV mono de 16 kHz (Messenger e Instagram no aceptan el webm que graba Chrome) y se adjunta con reproductor de vista previa; se envía por el mismo flujo de archivos (sin cambios en funciones ni base de datos). Probado con Chromium: webm/opus → WAV válido.

## 2026-12-03 — Producto: la IA contesta ráfagas completas; archivos y enlaces visuales en Social Hub

- **Diagnóstico (30 h de La Casa del Centro, `ai_responses.decision_reason`):** la IA ya contesta varios mensajes seguidos cuando hay información. Lo que seguía sin respuesta tenía tres causas: (1) el validador de cifras bloqueaba respuestas que repetían los datos del propio cliente ("19 de diciembre 8:00"); (2) en una ráfaga solo se analizaba el último mensaje ("Para 15 personas porfi") y se perdía la pregunta real; (3) falta información en el Asistente (tolerancia, precios de talleres, paquetes grandes, ciudad) y varios precios solo están en imágenes, que la IA no lee.
- `_shared/ai/engine.ts`: las cifras que aparecen en mensajes del **cliente** se aceptan (nunca las del negocio).
- `_shared/ai/context.ts` `armarPregunta()` + `meta-webhook`: la pregunta es la unión de los mensajes del cliente sin respuesta (máx. 5, últimas 6 h); lo anterior va como historial. Pruebas `pregunta_test.ts`; total 123/123.
- **Archivos al responder:** botón 📎 (o pegar con Ctrl+V) en el cuadro de respuesta; hasta 5 archivos de 25 MB (imágenes, video, audio, PDF) con vista previa y ✕. `meta-send-message` da un permiso de subida temporal a `social-media/<empresa>/enviados/<conversación>/` (sin migración: bucket y lectura de v27) y envía a Meta solo rutas de esa carpeta; se guardan como mensajes con `media_url` y se ven en el chat. Funciona con o sin texto, también fuera de 24 h con HUMAN_AGENT como el texto.
- **Enlaces visuales:** en las burbujas los enlaces son clicables; debajo, un enlace a imagen se ve como miniatura y los demás como tarjeta con ícono del sitio, dominio y ruta.

## 2026-12-02 — Fix: inicio de sesión con correo pegado

- `js/login.js`: el correo se limpia antes de enviarlo (quita "mailto:", espacios y mayúsculas). Un correo copiado de un enlace fallaba con "invalid format".
- Los errores más comunes de Supabase Auth (espera entre intentos, formato inválido, credenciales incorrectas, correo sin confirmar, correo ya registrado) se muestran en español.

## 2026-12-02 — Legal: aviso de privacidad actualizado para la revisión de Meta

- `privacidad.html`: el proveedor de IA es Anthropic (Claude), ya no Groq; se agrega Google (YouTube Data API) sin datos personales.
- Tabla de permisos de Meta con los 13 de la solicitud (estadísticas, anuncios solo lectura, business_management, acceso a contenido público de Instagram, public_profile).
- Nueva sección 6, Comunidad de inspiración y contenido público: qué se comparte entre empresas que aceptan los términos, tendencias por hashtag sin usuario del autor, borrado a los 45 días. Las secciones siguientes se renumeran (eliminación de datos pasa a la 10; el ancla `#eliminar-datos` no cambia).
- Datos de empresas conectadas (estadísticas, historias archivadas, campañas) y su conservación; perfil del contacto y ventana de 24 h.
- `docs/META-REVISION-APP.md`: los textos de mensajería dicen que una persona revisa cada sugerencia (el envío automático sigue apagado); se quita la afirmación no verificada de que Anthropic no entrena con los datos.

## 2026-12-01 — Fix: miniaturas de tendencias por hashtag

- **[Fix]** Las publicaciones por hashtag salían sin miniatura.
  - Ahora se pide `children{media_type,media_url}`, y un carrusel muestra su primera foto.
  - Los videos y reels por hashtag no traen portada en la API de Meta: muestran "🎬 Video · Instagram no da su portada" en lugar de un cuadro gris.
  - El mensaje "Pendiente de aprobación de Meta" ahora incluye el texto original de Meta, para diagnosticar.
- **[Verificado]** La búsqueda por hashtag funciona en modo de prueba (Instagram Public Content Access en "Listo para la prueba"): #restaurante trajo publicaciones con hasta 6,864 me gusta.

## 2026-12-01 — Producto: tendencias por hashtag de Instagram (v50)

- **[Decisión del PO]** Ver lo que está en tendencia en los buscadores de cada red, según el giro.
  - Facebook, Instagram y TikTok no dan acceso a sus buscadores para apps, y el *scraping* viola sus términos; además pondría en riesgo la app de Meta del portafolio Dunihub.
  - Se eligió la **búsqueda oficial de hashtags de Instagram**. YouTube Shorts queda como fuente opcional.
- **[Feature]** Nuevo tipo de fuente **# Hashtag de Instagram** en Tendencias externas.
  - Usa `ig_hashtag_search` + `top_media` con la conexión de Instagram de la empresa y trae las publicaciones con más interacción de los últimos 30 días.
  - Se sugieren hashtags por giro (por ejemplo, cafetería → #cafeteria, #cafedeespecialidad, #coffeetime).
  - Meta no da el autor ni las visualizaciones del contenido por hashtag, así que no se muestran ni se calcula el engagement.
- **[Requisito]** Meta debe aprobar **"Instagram Public Content Access"**. Mientras tanto, la fuente muestra "Pendiente de aprobación de Meta". La guía de la solicitud (texto en inglés, video y datos) está en `docs/META-REVISION-PUBLIC-CONTENT-ACCESS.md`.
- **[DB]** `supabase_schema_v50.sql`: `trend_sources.kind` admite `instagram_hashtag`.
- **[Tests]** 2 pruebas nuevas en `tendencias_test.ts`.

## 2026-12-01 — Producto: 🔥 Tendencias externas en Inspiración (v49, fase 3)

- **[Feature]** La columna **🔥 Tendencias externas** del bloque Inspiración ya funciona:
  - cada empresa sigue búsquedas de **YouTube Shorts** y **cuentas de Instagram** de referencia (máximo 8 fuentes), con sugerencias según su giro;
  - muestra las 10 piezas con mayor puntaje, con miniatura, plataforma, autor, fecha, visualizaciones, me gusta, comentarios, engagement, crecimiento por día y nivel 🟢🟡🔴;
  - **🔎 Analizar por qué funciona** da por qué funciona, patrón, emoción, gatillo psicológico, formato, dificultad e idea para tu negocio.
- **[DB]** `supabase_schema_v49.sql`:
  - `trend_sources` (RLS por empresa; escriben admin y director);
  - `external_trends` (solo escribe la función);
  - pg_cron `tendencias-diarias` a las 10:30 UTC.
- **[Backend]** Edge Function `tendencias` (cron, `actualizar`, `analizar`) y `_shared/ai/tendencias.ts`, con 7 pruebas. YouTube requiere el secreto `YOUTUBE_API_KEY`, que crea el PO.
- **[Pruebas]** `supabase/tests/tendencias_aislamiento.sql`.
- **[Docs]** `docs/MODULO-INSPIRACION.md` §8.

## 2026-12-01 — Producto: términos de la comunidad publicados (2026-12) y "Dejar de participar" (v48)

- **[Legal]** El PO aprobó el borrador de los **Términos de la comunidad de inspiración MAHP** y lo publiqué en `platform_terms` como versión **2026-12**, con 3,404 caracteres; queda registrado en `audit_log` como `terminos_publicados`.
  - El borrador se armó revisando cláusulas comparables de Sprout Social, Later, Hootsuite y Metricool, y la LFPDPPP de 2025.
  - **Fase de prueba:** los datos entre [corchetes] (razón social, ciudad, correo de contacto, fecha y mecanismo de salida) se dejan sin llenar a propósito. Se completarán, con una versión nueva, cuando el PO inicie la fase de comercialización. Se recomienda revisión de un abogado antes de esa fase.
- **[Feature]** **Dejar de participar** (punto 9 de los términos), con `leave_platform_terms()` en `supabase_schema_v48.sql`, solo para company_admin.
  - Borra la aceptación de la empresa, quita **de inmediato** su contenido del ranking (`inspiration_items`) y lo registra como `comunidad_abandonada`.
  - En Inspiración, una empresa que participa ve "✅ participa" con **Ver términos** y **Dejar de participar**.
  - El modal de términos solo ofrece "Acepto" a un admin cuya empresa aún no los ha aceptado.
- **[Admin]** Etiquetas legibles en la actividad: `terminos_publicados` y `comunidad_abandonada`.

## 2026-12-01 — Documentación: RFC-001 Predictive Calendar (propuesta)

- **[Diseño]** `docs/RFC-001-PREDICTIVE-CALENDAR.md`: calendario predictivo semanal/quincenal/mensual con Predictive Score, confianza, "¿Por qué?", aprendizaje predicción → resultado y Predictive Accuracy. Sin código ni migraciones: pendiente de las decisiones D1–D9 del PO.
- Basado en un diagnóstico verificado: ~150 piezas en 2 empresas (Reels es el único grupo con muestra útil), sin ciudad/estado ni vínculo actividad ↔ publicación (fase 0), sin API comercial de tendencias en TikTok y Google Trends en alfa cerrada. Por eso el MVP usa un modelo bayesiano explicable sobre datos propios (ADR-015) y la IA solo propone ideas y redacta; las cifras las calcula el código (ADR-014).

## 2026-12-01 — Producto: 💡 Inspiración — Lo Mejor de MAHP (v47, fases 1 y 2)

- **[Decisiones del PO]**
  - El bloque va en la pestaña **Calendario**.
  - Compartir el contenido entre empresas se autoriza aceptando los **términos de la comunidad**. MAHP aporta el texto legal y el super_admin lo publica; sin términos publicados no se comparte nada.
  - Se comparte la imagen, el formato, la red, el giro, la fecha y las cifras, nunca la empresa ni el texto.
  - Las fuentes externas (YouTube Shorts y cuentas de Instagram elegidas) quedan para la fase 3.
- **[Feature]** **🏆 Lo Mejor de MAHP**: ranking diario por **Score MAHP** (0–100), con filtros de 7, 30 o 90 días y por giro.
  - Cada tarjeta muestra la miniatura, formato, red, giro, fecha, alcance, visualizaciones, me gusta, comentarios, compartidos, guardados y engagement.
  - Incluye el **patrón detectado** por la IA y el botón **✨ Generar versión adaptada** (idea, gancho, guion, copy, CTA y hashtags), que usa solo los datos que el negocio publicó.
- **[Feature]** El giro de cada empresa lo elige el admin. Los términos se aceptan desde el aviso del bloque, también en las empresas que ya existen. En el panel de administración hay una tarjeta nueva, **📜 Términos de la comunidad MAHP**, para publicar versiones.
- **[DB]** `supabase_schema_v47.sql`:
  - `companies.industry`, `platform_terms` y `company_terms_acceptance`;
  - `inspiration_items`, una caché diaria cerrada al navegador que se lee con `get_mahp_inspiration`, función que no devuelve empresa ni texto;
  - `inspiration_adaptations`, el use_case `inspiracion` y el pg_cron `inspiracion-diaria` a las 11:00 UTC.
- **[IA]** Edge Function `inspiracion` (`patrones`, `adaptar`), con `_shared/ai/inspiracion.ts`:
  - descarta cifras sin fuente y texto copiado de la referencia (7 o más palabras seguidas);
  - 5 pruebas.
- **[Pruebas]** `supabase/tests/inspiracion_privacidad.sql`.
- **[Docs]** `docs/MODULO-INSPIRACION.md`.

## 2026-12-01 — Producto: Seguimiento de respuestas desplegable

- **[UX]** La tarjeta **⏱️ Seguimiento de respuestas** de Social Hub ahora se despliega igual que las demás secciones: empieza contraída y se abre o se cierra con el botón **Mostrar ▾ / Ocultar ▴** de su título. Aplica en `empresa.html`, `directivo.html` y `colaborador.html`. Los datos se siguen calculando al abrir la pestaña, así que al desplegarla ya están listos.

## 2026-12-01 — Producto: métricas conversacionales en Social Hub (v46)

- **[Decisiones del PO, 2026-12-01]**
  - Niveles medidos sobre el % respondido en menos de 1 h; el nivel Alto pide además más del 90% en menos de 10 min, como Instagram.
  - La tarjeta principal muestra el **promedio** y, al lado, el **tiempo típico** (mediana).
  - Respuestas de IA **por mensaje recibido y por conversación**.
- **[Feature]** El panel **⏱️ Seguimiento de respuestas** se rediseña:
  - **Nivel** Bajo, Medio, Bueno o Alto, con una escala de 4 escalones, la regla del siguiente nivel, una barra de avance y cuántas respuestas a tiempo faltaron.
  - Tarjetas KPI, cada una con tendencia contra el periodo anterior:
    - tiempo promedio de primera respuesta, con el tiempo típico al lado;
    - % de mensajes respondidos y sin responder;
    - respuestas de IA por mensaje y por conversación;
    - **automatización**: % de IA contra el equipo, y el tiempo promedio de cada uno.
  - **Gráficas de tendencia** por día, semana o mes: tiempo de respuesta, % respondido y % en menos de 1 h, automatización, respuestas de IA por mensaje.
  - **Insights automáticos**: conversaciones pendientes por más de 24 h, cambio del tiempo promedio, fines de semana más lentos, horas lentas, nivel de automatización, siguiente nivel, promedio inflado.
  - Filtros por red y por periodo de 7, 30 o 90 días; la vista inicial es por semana, porque por día las gráficas se veían muy accidentadas. Se adapta al celular.
- **[DB]** `supabase_schema_v46.sql`: `message_response_timeseries(company_id, días, granularidad, red)`, de solo lectura.
  - Es SECURITY DEFINER con autorización explícita por empresa.
  - Devuelve el periodo actual, el anterior, las series, la comparación entre semana y fin de semana, las horas y los pendientes por más de 24 h.
  - Excluye las promociones masivas (v42) como respuesta.
  - Una salida cuenta como respuesta solo **dentro de 24 h**, que es la ventana de Meta; sin esa regla, el promedio salía en ~9 h por salidas de días después.
  - La tendencia solo se muestra si el periodo anterior tiene al menos 10 mensajes.
- **[Código]**
  - `js/shared/respuestasCalculo.js` (nuevo): niveles, tendencias e insights, con 7 pruebas en `respuestas_calculo_test.ts`.
  - `js/shared/respuestas.js`: panel reescrito.
- **[Docs]** `docs/MODULO-METRICAS-CONVERSACIONALES.md`.

## 2026-12-01 — Producto: la IA automática contesta los saludos

- **[Decisión PO]** Un saludo solo ("Holaaa buenos días", "Buen día", "Hola buenas noches") se contesta en automático con un saludo para propiciar la conversación de venta, y la IA espera la pregunta que sigue.
- Texto fijo, sin llamar al modelo (costo 0, no puede inventar): `saludoAutomatico()` en `_shared/ai/context.ts` devuelve el mismo saludo del cliente (días/tardes/noches) o, si solo dijo "hola", el de la hora de la Ciudad de México, + "¿En qué puedo ayudarte?".
- `decidirSaludo()` en `_shared/ai/autopilot.ts`: solo modo automático, interruptor global, sin pausa de empresa, dentro de 24 h; no saluda si el cliente ya escribió su pregunta (ráfaga) ni si el negocio escribió en la conversación en las últimas 12 h. `meta-webhook` registra el saludo en `ai_responses` (`model = 'plantilla-saludo'`) antes de enviarlo; `asistente-probar` muestra qué saludo se enviaría.
- Pruebas: 104/104 (`saludo_test.ts` nuevo).

## 2026-12-01 — Producto: la IA automática sigue contestando después de una transferencia

- **Problema (reportado por el PO):** en modo automático la IA solo contestaba el primer mensaje; los siguientes quedaban sin respuesta aunque hubiera información publicada. Causa: cualquier transferencia (muy seguido por un simple saludo, que no cita fuentes) ponía `ai_paused` y la IA callaba en toda la conversación hasta marcarla resuelta. En La Casa del Centro, 28 de las últimas 60 respuestas se bloquearon solo por eso, varias con confianza 0.90+.
- **[Decisión PO]** Después de transferir, la IA sigue atenta: contesta lo que sabe; lo que no, no repite la transferencia y deja la conversación como no leída para el equipo. ADR-022 regla 16 actualizada.
- `_shared/ai/autopilot.ts`: `pausaConversacion` → `yaTransferida` (ya no detiene el envío); nueva acción `avisar_equipo`. `meta-webhook` la aplica con `status = 'nuevo'` (salvo conversaciones resueltas).
- `_shared/ai/context.ts` (`esTrivial`): saludos solos aunque estiren letras ("Holaaa buenos días", "Buen día", "Hola buenas noches") son triviales: no se transfieren ni entran como "pregunta" en el aprendizaje.
- Pruebas: 87/87 (`deno test _shared/ai/`), con casos nuevos para transferida-sabe / transferida-no-sabe / saludos. Desplegado `meta-webhook` (`--no-verify-jwt`) y `asistente-probar`.

## 2026-12-01 — Fix: "statement timeout" en Seguimiento de respuestas (v45)

- **[Fix]** La tarjeta mostraba "No se pudo calcular: canceling statement due to statement timeout".
  - **Causa:** el rol `authenticated` tiene un límite de ~8 s por consulta, y `message_response_stats` revisaba el RLS fila por fila y buscaba la respuesta de cada mensaje con una subconsulta aparte. La prueba anterior se hizo con el rol de administrador, que no tiene ese límite, y por eso no se detectó.
  - **Cambios** (`supabase_schema_v45.sql`):
    - la función es SECURITY DEFINER y revisa una sola vez, al inicio, que el usuario sea super_admin o miembro de esa empresa (`my_company_id()`); si no, responde "No autorizado";
    - la primera respuesta de cada mensaje se calcula con una función de ventana en lugar de una subconsulta por mensaje;
    - se agregaron los índices `messages(company_id, sent_at)` y `messages(conversation_id, sent_at)`.
  - **Verificado como usuario normal con límite de 8 s:** 90 días en 0.06 s; los resultados son iguales a los de v44; pedir otra empresa responde "No autorizado".

## 2026-11-30 — Producto: seguimiento de respuestas en Social Hub (v43)

- **[Feature]** Tarjeta **⏱️ Seguimiento de respuestas** en Social Hub (admin, director y colaborador), parecida al indicador de Instagram "Seguimiento de respuestas a mensajes". Muestra:
  - **Nivel** al estilo de Instagram: "Nivel alto" si responde más del 90% en menos de 10 min; "menos de una hora" si responde más del 75% en menos de 1 h; luego "unas horas" y "un día o más".
  - % de mensajes respondidos en menos de 10 min y en menos de 1 h, con una barra que marca la meta, el tiempo típico (mediana) y los mensajes sin respuesta.
  - **Qué falta para el siguiente nivel**: cuántas respuestas a tiempo faltaron con los mismos mensajes, las horas más lentas del día y consejos que apuntan a herramientas de MAHP (modo automático, preguntas frecuentes) y de Instagram (bienvenida, preguntas al iniciar un chat).
  - **🤖 Respuestas con la IA de MAHP**: % de mensajes que contestó la IA y cuántos el equipo, respuestas de IA por cada mensaje recibido, y tiempo típico de la IA contra el del equipo.
  - Filtros por red (todas, Instagram, Facebook) y periodo (7, 30 o 90 días).
- **[Cálculo]** `message_response_stats(company_id, días)` (`supabase_schema_v43.sql`, SECURITY INVOKER: usa el RLS del usuario):
  - Un "mensaje recibido" es el primer mensaje del cliente después de una respuesta del negocio; los mensajes seguidos cuentan como uno.
  - Su respuesta es el primer mensaje saliente siguiente, ya sea del equipo (desde MAHP o desde la app de Meta) o de la IA.
  - Los mensajes sin respuesta de menos de 1 h todavía no cuentan.
  - Meta no publica por API su indicador, así que el de MAHP puede variar un poco del de Instagram.
- **[Ajuste v44]** `supabase_schema_v44.sql` cambia qué cuenta como "sin respuesta":
  - Las despedidas cortas sin contestar ("gracias", "ok", "perfecto") ya no cuentan, porque no piden respuesta.
  - Tampoco cuentan las conversaciones sin **ninguna** respuesta registrada en MAHP. En La Casa del Centro eran 192 de 217, casi todas del 2 al 22 de noviembre; pudieron contestarse fuera de MAHP antes de que se guardaran esas respuestas.
  - Ambas cifras se muestran aparte en la tarjeta.
  - Resultado en La Casa del Centro (Instagram, 30 días): pasa de 43% a **67% en menos de 1 h**, y 93% el mismo día. Instagram indica "más del 75%".

## 2026-11-30 — Producto: celular — barra de pestañas completa y conversación a pantalla completa en Social Hub

- **Barra de abajo:** las 7 pestañas de Empresa caben a lo ancho (texto en 2 renglones si hace falta, 9 px). Antes medían 64 px cada una y "Social Hub" quedaba fuera de la pantalla; deslizar la barra no era evidente (reportado en iPhone).
- **Social Hub (≤ 700 px, `js/shared/socialHub.js` + `.conv-abierta`):** antes lista (300 px) y conversación (400 px) se apilaban y el chat quedaba de unos pocos renglones debajo de la cabecera, el análisis de IA y el aviso de 24 h. Ahora la lista ocupa la pantalla; al tocar una conversación, esta la reemplaza a casi toda la altura (lleva la vista hasta ella) y **← Conversaciones** regresa a la lista. Botones Historial/Asignar/Resolver en un renglón bajo el nombre; el panel de análisis y sugerencia de IA se limita a ~1/3 y se desplaza por dentro. En escritorio no cambia nada.

## 2026-11-30 — Producto: guía animada "Cómo instalar MAHP" en el inicio de sesión

- `login.html`: botón **📲 ¿Cómo instalar MAHP en tu celular? Ver simulación ▶** debajo de la tarjeta de inicio de sesión (se oculta si ya se abrió como app).
- `js/guiaInstalar.js` (script clásico): abre una ventana con un teléfono dibujado en HTML/CSS donde un "dedo" recorre los pasos, con pestañas **Android** (Chrome → Instalar → confirmar → ícono → app) e **iPhone/iPad** (Safari → ••• → Compartir → Agregar a pantalla de inicio → Agregar → ícono → app). Se reproduce sola en bucle; tiene pausa, repetir y puntos para ir a un paso. Elige la pestaña según el teléfono. Con "reducir movimiento" empieza en pausa. No es un video: no pesa, se ve nítida y se mantiene al día con el sitio.
- `js/pwa.js`: el aviso de iPhone ahora menciona ••• (iOS reciente) y, en la página de inicio de sesión, trae el botón **Ver cómo** que abre la guía. Estilos `.gi-*` en `assets/styles.css`.

## 2026-11-30 — Producto: MAHP instalable como app (Android, iPhone/iPad, escritorio)

- `manifest.json` completo (nombre, `start_url` = `login.html`, `display: standalone`, colores) e íconos PNG en `assets/icons/` (192, 512, maskable 512 y `apple-touch-icon` 180) generados desde `assets/mahp-icon-1024.png`.
- `sw.js`: service worker mínimo para que Android ofrezca "Instalar". **No guarda en caché código ni datos** (todo va a la red, para que las versiones nuevas se vean al momento); solo guarda `offline.html`, que aparece si se abre una página sin conexión.
- `js/pwa.js` (script clásico, en `login`, `empresa`, `directivo`, `colaborador`, `admin`): registra el SW; en Android/Chrome/Edge muestra un aviso con botón **Instalar**; en iPhone/iPad muestra cómo hacerlo (Compartir → "Agregar a pantalla de inicio"). No aparece si ya se abrió como app; si se cierra, no vuelve en 30 días.
- Las páginas de la app ahora tienen `<meta name="viewport">` (antes no la tenían y en el celular se veían como escritorio reducido) y etiquetas de Apple (`apple-touch-icon`, título "MAHP", barra de estado).
- `index.html` (landing, sistema visual aislado): solo se agregó el `apple-touch-icon`.
- Ajustes para celular (al activar el viewport aparecieron desbordes): la barra superior y la de pestañas se desplazan de lado; las tablas se desplazan en vez de **ocultar las columnas 4+** (regla vieja que habría escondido botones como Editar/Borrar); el botón del calendario IA, el selector de cuenta publicitaria y las filas de campañas de Meta Ads (`.ads-fila`) caben en 390 px. Verificado en las 7 pestañas de Empresa a 390 px: ninguna se sale de lado. Barra de estado de iOS estándar (sin `viewport-fit=cover`).

## 2026-11-30 — Producto: directorio de contactos y promociones en la ventana de 24 h (v42)

- **[Decisión]** El PO pidió guardar el usuario de quienes escriben, para enviarles promociones de forma masiva. Meta solo permite escribir a quien envió un mensaje en las últimas 24 horas. Por eso el PO eligió, el 2026-11-30:
  - **(1)** un directorio de contactos con etiquetas;
  - **(2)** promociones a quienes tienen la ventana de 24 h abierta.

  Para llegar a todos se recomienda un anuncio dirigido al público "personas que enviaron un mensaje". Los mensajes de marketing de pago de Meta quedan para evaluar más adelante. El directorio lo ve toda la empresa; las promociones las envían admin y director.
- **[Feature]** Tarjeta **👥 Contactos que nos escriben** en Redes sociales (`empresa.html` y `directivo.html`, `js/shared/contactos.js`):
  - Muestra cada contacto con foto, nombre, @usuario, red, seguidores, si te sigue (Meta solo lo informa en Instagram), último mensaje y una etiqueta "24 h" si la ventana sigue abierta.
  - Filtros por red, etiqueta, ventana abierta y "te sigue", y búsqueda.
  - **Etiquetas** editables y casilla **No enviar** promociones.
  - Descarga en CSV.
  - Botón "Completar perfiles" para pedir a Meta los datos de contactos que aún no los tienen.
- **[Feature]** **📣 Enviar promoción** (admin y director), por la Edge Function `promociones`:
  - Llega solo a quien escribió en las últimas 23 h 45 min, respeta los filtros de red y etiqueta y excluye a quien marcó "No enviar".
  - Se envía con `messaging_type: RESPONSE`, nunca con una etiqueta.
  - Máximo 200 destinatarios por envío y un envío cada 10 minutos.
  - Cada mensaje queda en la conversación de la bandeja. El envío queda en `promo_broadcasts` / `promo_broadcast_recipients` y en `audit_log` como `promocion_enviada`.
- **[Datos]** `meta-webhook`: cuando alguien escribe, guarda `last_inbound_at` y, una vez por semana como máximo, su perfil de Meta (`perfilDeContacto`). En Instagram eso incluye usuario, nombre, foto, seguidores y si se siguen; en Messenger, nombre y foto. Corre en segundo plano y no retrasa el mensaje.
- **[DB]** `supabase_schema_v42.sql`:
  - columnas nuevas en `customer_identities` (perfil y `last_inbound_at`, calculado desde el historial);
  - en `customers`: `tags` y `promo_opt_out`;
  - tablas `promo_broadcasts` y `promo_broadcast_recipients` (solo lectura para admin, director y super_admin; solo escribe la función).
- **[Admin]** Etiquetas legibles en el registro de actividad para `promocion_enviada` y las acciones de Contenido maestro.

## 2026-11-30 — Producto: Contenido maestro a pantalla completa

- **[UX]** Al pulsar **🏆 Contenido maestro**, la pestaña Redes sociales muestra **solo el escritorio**. Se ocultan las demás tarjetas (📣 Tendencias de campañas, Canales de redes sociales, Seguidores actuales, Reportar cambio de seguidores, Historial de seguidores) y el título "📊 Estadísticas de Meta". **← Volver a Redes sociales** las vuelve a mostrar.
  - Funciona en `empresa.html` y en `directivo.html`.
  - El código está en `enfoqueMaestro()` (`metaInsights.js`), que pone y quita las clases `cm-enfoque` y `cm-card-activa`.

## 2026-11-30 — Producto: listas desplegables con botón en el título

- **[UX]** Todas las listas desplegables de la app (`<details>`) muestran ahora un botón **Mostrar ▾ / Ocultar ▴** a la derecha de su título, en lugar del triángulo del navegador. Es una sola regla en `assets/styles.css`, así que aplica a toda la app: Información guardada, Contenido de Instagram, Ver como tabla, Metas terminadas, actividades del calendario con IA, "Qué hacer y cómo", categorías de Contenido maestro y "¿No ves tu cuenta publicitaria?". Todo el título es clicable y se puede abrir con el teclado. La landing no cambia, porque usa otra hoja de estilos.
- **[UX]** **💡 Sugerencias de campaña** también es desplegable. Empieza contraída y muestra en el título el puntaje de Meta. El botón "✨ Analizar con IA" sigue en el título y, al usarlo, abre la sección para mostrar el resultado.
- **[UX]** **Tendencias de la campaña** (Redes sociales → Meta Ads) ahora es desplegable. Empieza contraída, muestra cuántas campañas hay en el título y recuerda si la abriste mientras sigas en la página.

## 2026-11-30 — Producto: Contenido maestro, cierre de brechas (fase 2.5) — v41

- **[Auditoría]** Se revisaron las secciones 8 a 14 de la especificación contra lo publicado en v40. Las decisiones del PO del 2026-11-30:
  - analizar o anotar una pieza la guarda sola en la biblioteca;
  - las cifras finales de las historias llegan por el webhook `story_insights`;
  - las notas son varias, con autor y fecha;
  - la aceptación se prueba en el navegador con el PO.

  Detalle completo en `docs/MODULO-CONTENIDO-MAESTRO.md`.
- **[UX §10]**
  - Cada tarjeta tiene **Ver detalles**, **Guardar**, **Analizar**, **Nota** y **Ver original** (o "Ver copia" si es historia).
  - **Ver detalles** abre una ventana con imagen grande, barras de comparación (percentil contra la mediana del grupo), gráfica del historial, notas y análisis.
  - En la biblioteca, las notas son una lista con autor y fecha.
- **[Meta §8]** `meta-insights`:
  - **Sincronización incremental:** lo publicado hace más de 30 días se consulta como máximo una vez por semana. Guarda `metrics_updated_at`.
  - Agrega una foto al historial **solo si las cifras cambiaron**.
  - Detecta originales **eliminados**: piezas de la biblioteca que Meta ya no encuentra quedan con `original_status = 'eliminado'`.
  - Si Meta responde 190, marca la conexión como `token_invalido`.
- **[Meta §8]** `meta-webhook` procesa `story_insights`: guarda las cifras finales de cada historia (`metrics_final`) y su foto del historial. Es aislado del flujo de mensajes, solo acepta valores numéricos y solo para historias de esa empresa.
- **[Seguridad §11]**
  - Registro en `audit_log` por trigger de: guardar, quitar, editar, analizar, notas y ajustes del índice.
  - Quitar un elemento borra también su imagen, a través de la función `contenido-maestro` con la acción `quitar`.
- **[DB]** `supabase_schema_v41.sql`:
  - columnas nuevas en `meta_content_insights` y `content_library`;
  - tabla `content_library_notes`: escriben admin y director, en un elemento de su empresa y a su nombre;
  - las notas únicas existentes se migran como primera nota;
  - triggers de auditoría.
- **[Pruebas §12]** `supabase/tests/contenido_aislamiento.sql`: prueba de aislamiento multiempresa (transacción con ROLLBACK).
- **[Docs §13]** `docs/MODULO-CONTENIDO-MAESTRO.md`: arquitectura, componentes, base de datos, RLS, integración con Meta, limitaciones, pruebas, riesgos, consumo y despliegue.

## 2026-11-30 — Producto: Contenido maestro (Content Intelligence Hub, fases 1 y 2) — v40

- **[Decisión]** Aprobado por el PO el 2026-11-30, a partir de la especificación "Content Intelligence & Inspiration Hub":
  - el botón se llama "Contenido maestro";
  - las fases 1 y 2 se construyen juntas;
  - la biblioteca la editan admin y director, y los colaboradores la consultan;
  - los pesos del índice los cambia solo el company_admin.

  La fase 3 (Biblioteca de inspiración MAHP, compartida y anonimizada) queda pendiente: requiere un texto de autorización que debe aportar el negocio.
- **[Feature]** Botón **🏆 Contenido maestro** en "Contenido de Instagram" (Redes sociales). Abre un escritorio dentro de la misma pestaña, con "← Volver"; no es otra aplicación ni pide otro inicio de sesión (`js/shared/contenidoMaestro.js`). Tiene estas secciones:
  - **Historias destacadas**, **Publicaciones destacadas** y **Reels destacados**: tarjetas con miniatura, fecha, cifras, disponibilidad del original (publicada, expirada con copia, expirada sin copia), índice de rendimiento y filtro "Solo destacados". Se ordenan por índice o por cada métrica.
    - Las cifras se distinguen así: "—" cuando Meta no dio el dato, "0" cuando el dato es cero, y "Cifras todavía no sincronizadas" cuando aún no hay datos.
  - **Biblioteca**: guardar desde cualquier tarjeta. Cada elemento lleva categoría, etiquetas, notas, campaña relacionada y estado (guardado, para replicar, replicado, archivado).
    - Se puede buscar, filtrar, ver el historial de cifras por día, abrir el original y quitar el elemento.
    - Las 7 categorías iniciales se crean al abrir la biblioteca por primera vez y se pueden administrar.
  - **Índice**: muestra la fórmula y los pesos, editables solo por el admin.
- **[Fórmula del índice de rendimiento]** Está en `_shared/ai/contenido.ts` y su copia para el navegador, `js/shared/indiceContenido.js`; una prueba verifica que ambas den el mismo resultado.
  1. Cada pieza se compara solo con su grupo: misma red y mismo formato (historia, reel o publicación) de los últimos 90 días.
  2. Al grupo solo entran piezas "maduras": historias de 24 h o más; publicaciones y reels de al menos `min_age_hours` (48 por defecto). Las más nuevas se marcan "en maduración".
  3. Por cada métrica con peso se calcula el percentil de la pieza en el grupo: (piezas debajo + ½ de las iguales) ÷ n × 100. Solo cuentan las piezas que tienen esa métrica; una métrica no disponible no cuenta como cero.
  4. Índice = promedio ponderado de esos percentiles. Si a la pieza le falta una métrica, su peso se reparte entre las demás.
  5. Es **destacado** si el índice es ≥ `threshold` (80) y el grupo tiene al menos 5 piezas.

  Pesos por defecto:
  - publicaciones y reels: reproducciones 25, alcance 15, interacciones 15, tasa de interacción (interacciones ÷ alcance) 15, compartidos 15, guardados 15;
  - historias: reproducciones 30, alcance 20, respuestas 20, compartidos 15, tasa 15.
- **[IA, fase 2]** "✨ Analizar con IA" sobre un elemento de la biblioteca: Edge Function `contenido-maestro`, acción `analizar`.
  - Recibe el texto, el formato, la fecha, las cifras, el índice y los percentiles, las medianas del grupo y el texto de las 5 piezas del mismo formato con mejor índice. Solo usa datos de la empresa y no envía imágenes.
  - Devuelve por qué pudo funcionar (como hipótesis, correlación y no causa), qué conservar, qué mejorar, ideas, cómo replicarlo y cuándo reutilizarlo.
  - Toda frase con un número que no esté en `<datos>` se descarta (`numerosSinFuente`); se permiten años y fechas como "14 de febrero".
  - Se cobra al presupuesto de IA con use_case `contenido`, con espera de 2 minutos por elemento.
- **[Datos]** `meta-insights`:
  - guarda una foto de las cifras de cada pieza de los últimos 90 días en cada corrida (`content_metric_snapshots`), que forma el historial;
  - para los reels pide además `ig_reels_avg_watch_time` e `ig_reels_video_view_total_time`; si Meta los rechaza, no se pierden las demás cifras.
- **[DB]** `supabase_schema_v40.sql`:
  - `content_metric_snapshots`: lectura para la empresa; solo escribe el service role.
  - `content_hub_settings`: el admin escribe.
  - `content_library_categories`: admin y director; incluye `content_library_seed()`.
  - `content_library`: la crea la función (copia la imagen al bucket privado `contenido`). Admin y director solo pueden editar categoría, etiquetas, notas, campaña y estado (permisos por columna) y quitar elementos. `ai_analysis` solo lo escribe la función.
  - bucket `contenido` (5 MB, solo imágenes, una carpeta por empresa);
  - `ai_usage_use_case_check` admite `contenido`.
- **[Fix]** La tabla Contenido de Instagram mostraba "↩ 0" cuando Meta no daba las respuestas de una historia; ahora no muestra la cifra.
- **[Tests]** `contenido_test.ts`, 9 pruebas, incluida la que compara la fórmula del navegador con la del servidor (85 en total).

## 2026-11-29 — Producto: archivo de historias de Instagram (v39)

- **[Feature]** Cada historia que publica una empresa queda archivada para revisar su rendimiento, aunque Meta la borre a las 24 h.
  - pg_cron `meta-historias` corre cada 2 horas y llama a `meta-insights` con `{ modo: 'historias' }`. Esa corrida trae las historias vivas, actualiza sus cifras (reproducciones, alcance, respuestas, compartidos, interacciones) y guarda **una copia de la imagen** (la portada, si es video) en el bucket privado `historias`, en `<company_id>/<media_id>`.
  - En la tabla Contenido de Instagram, el filtro **Historias** muestra el archivo con un resumen: cuántas hay, reproducciones y alcance por historia, y respuestas en total. La miniatura y el clic usan la copia guardada (URL firmada de 1 h).
  - Decisiones del PO (2026-11-29): guardar solo la imagen, no el video; lo ven todos los miembros de la empresa.
- **[DB]** `supabase_schema_v39.sql`:
  - columna `meta_content_insights.archived_path`;
  - bucket `historias` (5 MB, solo jpeg, png y webp), con lectura para la carpeta de la propia empresa o super_admin; solo el service role escribe;
  - cron `meta-historias` (`40 */2 * * *`).
- **[Frontend]** `cargarContenido` lee publicaciones (250) e historias (1000) por separado, para que las historias acumuladas no desplacen a las publicaciones.

## 2026-11-29 — Producto: quitar hoja de estilos inexistente de FullCalendar

- `empresa.html`, `directivo.html`, `colaborador.html` cargaban `fullcalendar@6.1.8/index.global.min.css`, que no existe (404; el navegador lo bloqueaba). FullCalendar 6 inyecta sus estilos desde el script, así que se quitó el `<link>`. Sin cambio visual.

## 2026-11-29 — Producto: tabla "Contenido de Instagram" en Redes sociales

- **[Feature]** Debajo de "Mejor contenido" hay una tabla desplegable, **Contenido de Instagram**, parecida al panel Contenido de la app de Instagram:
  - muestra cada publicación, reel e historia del periodo elegido (7, 30 o 90 días);
  - cada fila trae miniatura, texto, antigüedad ("5 h", "2 d"), me gusta, comentarios, compartidos, guardados o respuestas, y reproducciones;
  - se filtra por Todo, Publicaciones, Reels o Historias, y se ordena por Más recientes, Reproducciones, Alcance o Interacciones;
  - cada fila abre la publicación en Instagram;
  - la opción **Ver todo** muestra todo el contenido guardado, sin el límite de 7, 30 o 90 días, de lo más reciente a lo más viejo. Muestra reproducciones, alcance e interacciones juntas.
- **[Datos]** `meta-insights` ahora:
  - trae 50 publicaciones de Instagram, antes 30;
  - trae las **historias** (`/stories`) con `views`, `reach`, `replies`, `shares` y `total_interactions`.

  Meta solo da las historias mientras están publicadas (24 h). Se guardan con `media_type = 'STORY'` y conservan la última cifra capturada en la corrida diaria o al pulsar "Actualizar". Las historias no entran en "Mejor contenido".

  No hay migración: usa `meta_content_insights` (v29).

## 2026-11-29 — Infraestructura: nuevo enlace https://mahp-marketing.github.io/

- El repositorio pasó de `miguelangelhdezpadilla-art/mahp-marketing` a la organización **`mahp-marketing`** y se renombró a `mahp-marketing.github.io`, así el sitio vive en la raíz: **https://mahp-marketing.github.io/**. El enlace anterior deja de funcionar (GitHub Pages no redirige).
- Actualizados los enlaces canónicos y de vista previa (`index.html`, `privacidad.html`) y `package.json`.
- Pendiente fuera del código: URL del sitio y de redirección en Supabase Auth; dominios de la app, dominios del SDK de JavaScript y URL de privacidad en la app de Meta.

## 2026-11-28 — Producto: ficha de actividad para admin y directores

- Nuevo `js/shared/fichaActividad.js` (`mostrarFichaActividad`): al hacer clic en una actividad del calendario se abre una ficha con fecha, canal, estado y avance, responsable (o "👥 Todo el equipo"), campaña, quién la completó y las **especificaciones y procedimiento** (la descripción) ya desplegadas.
- `empresa.js` (admin): la ficha reemplaza el menú de texto "escribe 1, 2, 3 o 4"; las mismas acciones ahora son botones (Editar título, Observaciones, Asignar, Eliminar).
- `directivo.js` (director): el calendario antes no respondía al clic; ahora abre la ficha (solo lectura).
- `detalleTarea.js`: en el avance por colaborador, "📝 Qué hacer y cómo" aparece abierto para admin y director (para el colaborador sigue cerrado).

## 2026-11-28 — Producto: actividades de equipo (sin asignar) — v38

- Decisión del PO: una actividad **sin persona asignada** es del equipo. Todos los colaboradores de la empresa la ven en su calendario y en "Mis tareas" (con la etiqueta "👥 Actividad de equipo"); cualquiera reporta avance, sube evidencia o la marca como completada, y entonces desaparece para todos. Las asignadas siguen siendo solo de esa persona.
- `supabase_schema_v38.sql`: columna `actividades.completed_by` (la llena un trigger con `auth.uid()`); políticas `actividades_select_equipo`, `actividades_update_equipo` (un colaborador no puede asignársela), `activity_updates_insert_equipo`, `evidencias_insert_equipo`; `award_tarea_completada` da los puntos al asignado o, si es de equipo, a quien la completó.
- `js/colaborador.js`: carga las suyas + las de equipo; al completar, si otra persona ya la terminó, avisa y recarga.
- **Bug previo corregido**: cuando un colaborador reportaba 100%, la actividad seguía "pendiente" (el candado de v10 revertía el estado que ponía `sync_activity_progress`). Ahora pasa a "completada". Las 10 actividades atoradas así se marcaron completadas **sin dar puntos** (decisión del PO) y con `completed_by` = quien reportó el 100%. Verificado con una sesión de colaborador simulada (transacción revertida).
- La opción "Sin asignar" se llama ahora **"👥 Todo el equipo (sin asignar)"** (nueva actividad y calendario IA).
- Pendiente conocido (previo): el bucket de Storage `evidencias` tiene políticas abiertas (`public_access …`); conviene restringirlo por empresa.

## 2026-11-28 — Producto: calendario IA sugiere puestos, no personas

- Pedido del PO: la IA ya no recibe la lista del equipo ni sugiere colaboradores. En `responsable` escribe solo un **puesto** del negocio ("Encargado de mercadotecnia", "Cocinero 1", "Mesero 2"…), numerado si hay varios. La descripción guardada dice "Encargado: <puesto>".
- Los selectores "Asignar a" quedan en "Sin asignar"; la persona se elige a mano (por actividad o con "Asignar todas a").

## 2026-11-28 — Producto: calendario IA basado en el objetivo de la campaña, con instrucciones y responsable

- `js/shared/ia.js` (Generar calendario con IA): el prompt ahora incluye el **objetivo completo de la campaña** elegida (hasta 7 000 caracteres) y el **equipo** de la empresa (colaboradores y directores activos, con su rol). Por cada actividad la IA devuelve además: `descripcion` (qué y por qué, ligado al objetivo), `como` (3–5 pasos), `perfil_responsable` y `responsable` (nombre del equipo).
- Vista previa: cada actividad se despliega para ver qué hacer, cómo y quién; tiene su propio selector "Asignar a" con la persona sugerida por la IA preseleccionada. "Asignar todas a" cambia todas, o las regresa a "Como sugirió la IA".
- Al publicar, `actividades.descripcion` guarda descripción + pasos + responsable sugerido, y cada actividad se asigna a su persona.
- `js/shared/detalleTarea.js`: "Mis tareas" muestra la descripción de la actividad en un desplegable "📝 Qué hacer y cómo" (antes no se mostraba en ningún lado al colaborador).
- `generar-calendario`: tope de salida 6 000 → 14 000 tokens y timeout 90 → 140 s, para que quepan hasta 31 actividades con pasos.

## 2026-11-28 — Producto: borrar campañas; objetivo completo en el detalle — v37

- Botón **🗑️ Borrar** en cada campaña (solo `empresa.html`: admin y super_admin, como ya permitía `campaigns_write`). Pide confirmación.
- `supabase_schema_v37.sql`: al borrar una campaña, sus actividades se conservan y quedan "Sin campaña" (`actividades.campaign_id` → `on delete set null`) y sus objetivos/kpis se borran (`kpis.campaign_id` → `on delete cascade`). Antes la base impedía borrar una campaña con actividades u objetivos. Decisión del PO, 2026-11-28.
- Se quitó la sección **"Objetivos"** (kpis por campaña) y su formulario del detalle de la campaña (decisión del PO). Al abrir una campaña ahora se ve su **objetivo completo** (texto libre, con desplazamiento si es largo) y sus actividades. En la tabla, el objetivo se muestra como vista previa de 220 caracteres.
- "Nueva campaña": el campo Objetivo es un cuadro de varias líneas (hasta 10 000 caracteres).
- Datos: el texto de la campaña "stories" (empresa La Casa del Centro), que se había guardado por error como objetivo/kpi y cortado a 500 caracteres en la campaña, se movió completo al objetivo de la campaña y se borró ese kpi.

## 2026-11-28 — Producto: editar campañas (admin y directores) — v36

- Botón **✏️ Editar** en cada campaña de la tabla de Campañas, en `empresa.html` (admin) y `directivo.html` (director). Abre un formulario en la fila de detalle con nombre, objetivo, inicio, fin y estado (Activa / Pausada / Finalizada). Valida nombre y que el fin no sea antes del inicio. Código compartido en `js/shared/campanias.js` (`editarCampania`).
- `supabase_schema_v36.sql`: política `campaigns_update_director` — los directores pueden **editar** (no crear ni borrar) las campañas de su empresa. Pedido del PO, 2026-11-28.
- `directivo.js` ahora escapa el nombre y estado de la campaña con `sHtml` al pintarlos.
- Ajuste: en el formulario de edición, **Objetivo** es un cuadro de texto amplio (ancho completo, 8 líneas, redimensionable, hasta 10 000 caracteres; antes una línea de 500 que cortaba textos pegados) en lugar de una línea. El aviso de error ya no se muestra vacío.

## 2026-11-28 — Producto: lista de información de la IA desplegable y con buscador

- En la tarjeta del asistente (`js/shared/asistenteIA.js`), la tabla de "Información del negocio" va dentro de un desplegable cerrado por defecto ("📚 Información guardada (N entradas)") y tiene un buscador que filtra al escribir por tipo, título o texto, sin distinguir acentos ni mayúsculas. El estado abierto/cerrado y la búsqueda se conservan al editar, guardar o borrar. Solo cliente; sin cambios de base de datos.

## 2026-11-28 — Producto: Sugerencias de campaña (v35)

- **[Feature]** Bajo 📣 Tendencias de campañas (pestaña Redes sociales) hay un recuadro nuevo, **💡 Sugerencias de campaña**. Lo ven admin, director y super_admin (decisión del PO, 2026-11-28).
  - **Lo que dice Meta:** el puntaje de oportunidad (0–100) y las recomendaciones de rendimiento de la cuenta publicitaria (`/act_X/recommendations` y el campo `opportunity_score`). `meta-ads` las trae en cada sincronización. Si Meta no las da, se anota el motivo y las cifras se guardan igual.
  - **Análisis de la IA de MAHP (Claude):** botón "✨ Analizar con IA" (acción `analizar` de `meta-ads`). Compara los últimos 7 días con los 7 anteriores, por cuenta y por campaña, y entrega resumen, hallazgos, sugerencias con prioridad y una proyección de los próximos 7 días.
- **[Decisión]** El texto que escribe la IA de Meta (beta) dentro del Administrador de anuncios no está disponible por API. Por eso se usan las recomendaciones oficiales y un análisis propio.
- **[Seguridad/calidad]**
  - La proyección la calcula el código (`_shared/ai/campanas.ts`, `proyectar`): el mismo ritmo de los últimos 7 días con el mismo presupuesto. Claude solo la explica.
  - Toda frase del análisis con una cifra que no aparezca en el bloque `<datos>` se descarta (`validarAnalisisCampanas`, que usa `cifrasSinFuente`).
  - Los enlaces "Ver en Meta" solo se aceptan si son de facebook.com.
  - Se permite un análisis cada 10 minutos por empresa. El costo se cobra al presupuesto de IA con use_case `campanas`.
- **[DB]** `supabase_schema_v35.sql`:
  - tabla `meta_ads_analysis` (solo lectura para admin, director y super; solo escribe la función);
  - `ai_usage_use_case_check` admite `campanas`.
- **[UI]** El consumo de IA muestra las etiquetas "Aprendizaje de respuestas" y "Sugerencias de campaña".
- **[Tests]** `campanas_test.ts`, 6 pruebas nuevas (76 en total).

## 2026-11-27 — Producto: super_admin puede actualizar las estadísticas de Meta

- `meta-insights` rechazaba con 403 "No autorizado" al super_admin que abría una empresa donde no tiene membresía (solo revisaba `my_companies()`). Ahora acepta también `my_role() = 'super_admin'`, el mismo criterio que `meta-ads`. Sin cambios para los demás roles.

## 2026-11-27 — Producto: Social Hub e información para la IA en director y colaborador

- **[Feature]** `directivo.html` tiene una pestaña nueva, **Mensajes**: la bandeja (`renderSocialHub`) y la tarjeta **Información para la IA** (`renderAsistenteIA`). `colaborador.html` suma esa tarjeta a su pestaña Mensajes. Cumple D4: directores y colaboradores publican directo. El RLS de `knowledge_entries` y `knowledge_attachments` ya lo permitía.
- **[Fix]** `asistenteIA.js` con roles que no son administrador:
  - La sección de modo se muestra solo como lectura, porque `ai_set_mode` y `ai_assistants_update` son de company_admin. Al colaborador no se le muestra, porque no puede leer `ai_assistants`.
  - "Probar mi asistente" se oculta, porque `asistente-probar` responde 403 a otros roles.
- **[Nota]** Se publicaron solo estos cambios. El trabajo sin publicar de la sesión del motor de IA (aprendizaje, v34) quedó fuera del commit.

## 2026-11-25 — Producto: Social Hub para colaboradores

- **[Decisión]** Base de conocimientos (E4 de `MPS-002-004`): la construye la sesión del motor de IA. **D4 de `MPS-002-003` resuelta** por el Product Owner: colaboradores, directores y admins **publican directo** promociones, precios, horarios, FAQ, políticas e instrucciones, sin aprobación previa. El cambio de modo de IA sigue siendo de company admin.

- **[Feature]** `colaborador.html` / `js/colaborador.js` tienen una pestaña nueva, **Mensajes**, con la misma bandeja (`renderSocialHub`): leer, responder, usar sugerencias de IA, asignar y resolver. Se carga la primera vez que se abre. Conectar páginas y el consumo de IA siguen siendo solo de `empresa.html`. Sin cambios de permisos: el RLS ya daba a todo miembro de la empresa lectura y escritura sobre `conversations` y lectura de `messages`/`ai_responses`. Responder pasa por `meta-send-message`, que valida la sesión.

## 2026-11-27 — Producto: la IA imita el estilo del equipo; aviso de la ventana de 24 h

- **[Feature]** Opción 3 del aprendizaje: en cada respuesta (webhook y "Probar mi asistente") la IA recibe hasta 3 respuestas reales del equipo a preguntas parecidas (`elegirEjemplosEstilo`, últimos 30 días) en un bloque `<estilo_del_equipo>`, solo para imitar el tono. Los datos siguen saliendo solo de `<conocimiento>`: una cifra o enlace copiado de un ejemplo bloquea la respuesta (verificado con prueba). Prompt `social-v6`. 70 pruebas.
- **[UX]** Bandeja: si pasaron más de 24 h desde el último mensaje del cliente, se muestra un aviso y se desactiva el envío (Meta lo rechaza; la etiqueta `HUMAN_AGENT` requiere aprobación de Meta que la app no tiene: error 2018276). Se reactiva en vivo cuando el cliente vuelve a escribir.
- **[Pendiente]** Solicitar a Meta la función "Agente humano" (Human Agent) en la revisión de la app para responder hasta 7 días.

## 2026-11-27 — Producto: la IA aprende de las respuestas del equipo

- **[Feature]** Chat del Social Hub: cada respuesta enviada por el equipo tiene **💾 Guardar como respuesta**. Abre la pregunta del cliente (mensajes previos) y la respuesta para editarlas y se guarda como Pregunta frecuente (respuesta guardada), publicada o en borrador.
- **[Feature]** Edge Function nueva `ia-aprendizaje` (`--no-verify-jwt`; valida `x-cron-secret` o la sesión de admin/director/colaborador): cada noche junta los pares pregunta del cliente → respuesta humana de 30 días (`_shared/ai/aprendizaje.ts`), Claude Haiku detecta las preguntas repetidas en ≥2 conversaciones distintas (validado en código) y propone la respuesta con el estilo del equipo. Se guardan como **pendientes** en `knowledge_suggestions`; la IA no las usa hasta que alguien las publica.
- **[Feature]** Tarjeta Asistente de IA → **🎓 Lo que la IA aprendió de tu equipo**: editar, publicar, guardar como borrador o descartar; botón "Buscar aprendizajes ahora".
- **[DB]** `supabase_schema_v34.sql`, aplicada el 2026-11-27 con autorización del Product Owner: `knowledge_suggestions` (RLS admin/director/colaborador, solo la función inserta), `ai_usage.use_case` admite `aprendizaje`, pg_cron `ia-aprendizaje-diario` 10:00 UTC.
- **[Verificación]** Primer análisis real (La Casa del Centro): 19 pares, 3 propuestas del modelo, 2 aceptadas por el filtro, US$0.000544. 67 pruebas de Deno (6 nuevas). No probado en navegador.
- **[Pendiente]** Opción 3 (copiar el estilo del equipo en las respuestas) para después.

## 2026-11-26 — Producto: tendencias de campañas de Meta Ads

- **[Feature]** Pestaña **Redes sociales** (admin y director) → tarjeta **📣 Tendencias de campañas**: conversaciones con mensajes iniciadas, costo por conversación e importe gastado (últimos 7 o 30 días, terminando ayer como Meta, con % contra el periodo anterior), y cada campaña con estado, costo por conversación, % de cambio y mini gráfica diaria. `js/shared/metaAds.js`.
- **[Feature]** Edge Function nueva `meta-ads` (`--no-verify-jwt`; valida `x-cron-secret` o la sesión): lee `/{act}/campaigns` y `/{act}/insights` por campaña y día (62 días), resultado = `onsite_conversion.messaging_conversation_started_7d`. Acciones `sync` (admin/director) y `choose` (admin) para elegir la cuenta publicitaria.
- **[Feature]** `meta-oauth`: si el usuario acepta `ads_read`, guarda su llave larga (≈60 días) y sus cuentas publicitarias en `company_meta_ads`; con una sola cuenta se elige sola. El panel avisa 7 días antes de que venza.
- **[DB]** `supabase_schema_v33.sql`, aplicada el 2026-11-26 con autorización del Product Owner: `company_meta_ads` (la llave no es legible para `authenticated`, verificado), `meta_ads_campaigns`, `meta_ads_daily`, RLS solo admin/director/super_admin (decisión del PO), pg_cron `meta-ads-diario` 09:30 UTC.
- **[Pendiente]** Agregar `ads_read` a la configuración de Facebook Login for Business (`config_id` 1683981806659523) en el panel de Meta y reconectar Facebook. Sin eso no hay datos. Para empresas de terceros, `ads_read` requiere revisión de la app. No probado con datos reales.

## 2026-11-26 — Producto: bandeja más clara (colores, fechas y conversaciones antiguas)

- **[UX]** Lista de conversaciones: el último mensaje va en **negritas** si es del cliente, en verde si lo contestó la IA de MAHP y en amarillo fuerte si fue el mensaje de transferencia a una persona.
- **[UX]** Fechas relativas en la lista y en el chat: "Hoy", "Ayer", "Antier"; más atrás, la fecha.
- **[UX]** Las conversaciones con más de 20 días sin mensajes se ocultan de la bandeja (Facebook e Instagram), con un botón para verlas. Decisión del Product Owner: ocultar, no borrar; si el cliente vuelve a escribir, reaparecen con su historial. Los contadores de las pestañas cuentan solo los últimos 20 días.

## 2026-11-26 — Producto: modo automático verificado en producción; ajuste de reservaciones

- **[Verificación]** La Casa del Centro en `automatico` (activado por su admin el 2026-11-25 21:07 UTC). Respuestas automáticas reales: horario (confianza 0.90, citando la entrada de horario) y paquete para parejas (respuesta guardada tal cual + 2 imágenes).
- **[Fix]** Las preguntas de "cómo reservar" se transferían siempre, aunque la información publicada explica cómo hacerlo en la app. `reserva` deja de ser intención "siempre humano"; solo `queja` lo es. Confirmar, apartar, disponibilidad, grupos o cambios siguen transfiriendo vía `requiere_humano` (prompt `social-v5`). Consistente con ADR-022 #7 ("solo informa, no compromete"). 61 pruebas.
- **[Hallazgo]** En la conversación 104 respondió también otro sistema automático conectado a la página (mensajes "Nuestro horario es de 09:00:00 a 21:00:00." y "¡Vamos a reservar tu mesa!…"), con un horario distinto al publicado en MAHP. Pendiente de decisión del Product Owner.

## 2026-11-26 — Producto: respuestas guardadas con sus archivos

- **[Feature]** Una **Pregunta frecuente** funciona como respuesta guardada: si la IA la cita, se envía el texto tal cual lo escribió la empresa (no reescrito), y enseguida sus archivos (máx. 3). Prompt `social-v4`.
- **[Feature]** Modo asistido: la bandeja avisa "📎 Al enviarla se adjuntan N archivos". Al enviar la sugerencia, `meta-send-message` manda texto y archivos con el mismo tipo de mensaje (`RESPONSE` o `HUMAN_AGENT`) y los registra en el historial.
- **[Feature]** "Probar mi asistente" indica si usó la respuesta guardada y qué archivos se enviarían.
- **[Infra]** El Product Owner creó el secreto `AI_AUTO_SEND_ENABLED`. Desplegados `meta-webhook`, `meta-send-message` y `asistente-probar`. Sin cambios de base de datos.
- **[Test]** 56 pruebas de Deno (3 nuevas). No probado en navegador.
- **[Fix]** Prueba real (La Casa del Centro, "quisiera hacer una reservación"): la respuesta se cortó por `max_tokens` (límite de 400) al copiar una respuesta guardada larga, y no quedó sugerencia. Ahora la salida se amplía según la fuente más larga, hasta 1,500 tokens (`tokensDeSalida`); el tope en dólares no cambia. 60 pruebas.

## 2026-11-25 — Producto: enlaces y archivos en la información del asistente

- **[Feature]** Formulario de información del negocio → **Enlaces y archivos**: enlaces (con nombre) e imágenes, videos, audios y documentos de hasta 25 MB (`js/shared/asistenteIA.js`).
- **[Feature]** La IA comparte los enlaces de la información que usa; se bloquea cualquier enlace que no esté en la información publicada (`enlacesSinFuente`). En modo automático, los archivos de las entradas citadas se adjuntan después del texto (máx. 3, URL firmada de 10 min, solo `RESPONSE`). "Probar mi asistente" muestra qué se adjuntaría. Prompt `social-v3`.
- **[DB]** `supabase_schema_v32.sql` (aditiva): bucket privado `knowledge` (25 MB, solo imagen/video/audio/documentos; sin HTML ni SVG), políticas por carpeta de empresa, tabla `knowledge_attachments` con RLS.
- **[Test]** 53 pruebas de Deno (5 nuevas: enlaces, adjuntos citados, tope de 3, enlace inventado bloqueado).
- **[DB]** v32 también aplica la decisión D4 del Product Owner: colaboradores, directores y admins crean, editan y publican conocimiento y adjuntos (antes solo admin). El modo del asistente sigue siendo solo del admin.
- **[Infra]** v32 aplicada el 2026-11-26 con autorización del Product Owner. Verificado con rollback: archivo en la carpeta de otra empresa y enlace `javascript:` rechazados (23514); enlace y archivo propios aceptados; la búsqueda devuelve la entrada. `meta-webhook` y `asistente-probar` desplegados; página publicada.
- **[Pendiente]** No probado en navegador. En modo asistido, el envío humano todavía no adjunta los archivos. La pantalla de colaboradores aún no tiene la tarjeta de información.

## 2026-11-25 — Producto: base de conocimientos y respuestas automáticas (MPS-002-004 E4–E6)

- **[Decisión]** Product Owner, 2026-11-25: búsqueda de **texto** en español (sin proveedor de embeddings), piloto del automático en **La Casa del Centro** (en lugar de una página de prueba, ADR-022 #4) y autorización para aplicar v31.
- **[DB]** `supabase_schema_v31.sql` (aditiva), aplicada el 2026-11-25: `knowledge_entries`, `match_knowledge`, `ai_assistants`, `ai_set_mode`, `ai_set_auto_pause`, `conversations.ai_paused`. Las dos empresas quedan en `asistido`.
- **[Feature]** Social Hub → tarjeta **🧠 Asistente de IA**: información del negocio (agregar, editar, borrar, publicar, vigencia), **Probar mi asistente** (Edge Function nueva `asistente-probar`, uso `playground`) y modo de respuesta con mensaje de transferencia, seguridad mínima y pausa de emergencia.
- **[Feature]** `meta-webhook`: busca en el conocimiento de la empresa antes de responder. En `manual` no llama a la IA; en `asistido` deja el borrador, como antes; en `automatico` envía solo si pasa todas las salvaguardas (`_shared/ai/autopilot.ts`); si no, manda el mensaje de transferencia de la empresa y pausa la IA en esa conversación. Solo `RESPONSE` dentro de 24 h, espera de 8 s para ráfagas, tope por hora, relectura de la pausa justo antes de enviar e interruptor global `AI_AUTO_SEND_ENABLED`.
- **[Feature]** El motor cita sus fuentes (`[F1]`, `[F2]`…): se bloquean las citas inventadas y las cifras que no están en la fuente citada. Prompt `social-v2`.
- **[Test]** 48 pruebas de Deno (25 nuevas: citas y cada salvaguarda del automático). En producción, dentro de una transacción con rollback: RLS entre empresas, `match_knowledge` sin permiso para `authenticated`, requisitos de activación, búsqueda con y sin acentos o faltas, exclusión de borradores, vencidos y otra empresa. Esa prueba encontró un error en `ai_set_mode` (lista de requisitos), ya corregido y reaplicado.
- **[Pendiente]** Prender `AI_AUTO_SEND_ENABLED` (requiere confirmación del Product Owner) y probar en el navegador; prueba real de envío automático.

## 2026-11-25 — Producto: panel de consumo de IA (MPS-002-004, etapa E3)

- **[Feature]** `admin.html` → pestaña **Consumo IA** (solo super_admin): totales de hoy y del mes, tabla por empresa (estado, gasto contra límite, solicitudes, modelo), edición de límites (diario, mensual, tokens de salida, sugerencias por conversación/hora, permitir modelo avanzado con confirmación), **Suspender/Reanudar** con motivo, y catálogo de modelos (precios y activo; avisa si desactivar deja empresas sin IA).
- **[Feature]** Social Hub de cada empresa → tarjeta **Mi asistente: consumo de IA**: estado, medidores de gasto de hoy y del mes frente al límite, desglose del mes por uso. Sin precios unitarios del proveedor.
- **[Feature]** La pestaña Actividad de `admin.html` muestra los eventos `ai_limites_cambiados` / `ai_suspendida` / `ai_reanudada` con solo los campos que cambiaron.
- **[Código]** Nuevo `js/shared/consumoIA.js`. Lee las vistas de v28 (`ai_usage_status`, `ai_usage_daily`); sin cambios de base de datos.
- **[Infra]** Secreto `GROQ_API_KEY` borrado de Supabase con autorización del Product Owner (ningún código lo usaba).
- **[Verificación]** RLS simulada en producción dentro de transacciones de solo lectura con rollback: el company_admin de La Casa del Centro ve solo su empresa (3 solicitudes, US$ 0.000958 en el mes) y 0 filas de `ai_models`; super_admin ve las 2 empresas, sus límites y los 2 modelos. El corte de "hoy" respeta la zona horaria de México. **No probado en navegador** (el perfil de Playwright estaba en uso por otra sesión).

## 2026-11-24 — Producto: AI Response Engine desplegado (Claude)

- **[Infra]** `ANTHROPIC_API_KEY` guardada por el Product Owner en Supabase Secrets. `meta-webhook` (`--no-verify-jwt`) y `generar-calendario` desplegados con el motor de Claude.
- **[Fix]** `generar-calendario` respondía 403 al super_admin: esa cuenta no pertenece a ninguna empresa y trabaja sobre la que abre en `empresa.html?company_id=`. Ahora, solo cuando el rol es `super_admin`, la función acepta `company_id` en el body y carga el gasto al presupuesto de esa empresa. Los demás roles siguen limitados a su empresa activa.
- **[Fix]** `generar-calendario`: tiempo de espera de 90 s (antes 20 s, el del Social Hub) y hasta 6,000 tokens de salida, para que quepan 31 actividades (≈ $0.003 por calendario con Haiku).
- **[Fix]** `js/shared/ia.js`: el aviso muestra el mensaje de la función (límite diario, sesión, etc.) en lugar de "Edge Function returned a non-2xx status code".
- **[Verificación]** Primera llamada real (Social Hub, empresa 2): Anthropic respondió `400 credit balance is too low`. La reserva quedó liquidada como `fallida` sin costo, como debe ser. El Product Owner cargó saldo.
- **[Verificación]** Prueba de punta a punta (2026-11-25), datos reales en producción:
  - **Calendario** (super_admin sobre La Casa del Centro): Haiku 5.5, 2,852 tokens de entrada y 832 de salida, 4.2 s, **$0.000701**, `liquidada`.
  - **Social Hub** (DM real a La Casa del Centro, conversación 285): Haiku 5.5, 1,513 / 212 tokens, 3.0 s, **$0.000257**. Clasificó `consulta`, urgencia media, sentimiento neutro. El borrador no inventó disponibilidad ("En un momento le confirmamos…"); confianza 0.3 y `needs_human` = true, lo esperado sin base de conocimientos. No escaló a Opus (`allow_advanced` apagado). La sugerencia apareció en la bandeja y el equipo la aprobó.

## 2026-11-20 — Producto: MAHP AI Response Engine con Claude

- **[Docs]** `MPS-002-004` (auditoría y arquitectura del motor, hallazgos H10–H14) y `ADR-023` (Claude como proveedor, Haiku 5.5 económico y Opus 5.5 avanzado), aprobados por el Product Owner.
- **[Feature]** `supabase/functions/_shared/ai/`: capa de proveedor intercambiable (adaptador de Anthropic con el SDK oficial 1.5.0), motor de sugerencias con escalera de costo (omite mensajes triviales, usa Haiku y recurre a Opus solo si la empresa lo permite), recorte de contexto (últimos 6 mensajes, límite de tokens por empresa), salida JSON estructurada, validación por código (bloquea precios, porcentajes, horas y fechas sin fuente, y respuestas que filtran instrucciones) y contabilidad con reserva y liquidación.
- **[Feature]** `meta-webhook`: el análisis pasa de Groq al motor y ahora usa historial reciente. Guarda confianza, `needs_human`, costo y también las sugerencias **bloqueadas** (solo para auditoría; la bandeja no las muestra). Tope de 10 generaciones por conversación por hora.
- **[Sec]** **H11** `generar-calendario`: pasa a Claude, toma la empresa de la sesión, limita el prompt a 12,000 caracteres y a 20 solicitudes por usuario por hora, aplica el presupuesto de la empresa, registra el consumo en `ai_usage` y ya no reenvía al navegador el error crudo del proveedor. La respuesta conserva el formato que usa `js/shared/ia.js`.
- **[DB]** `supabase_schema_v28.sql` (aditiva): `ai_models`, `ai_company_limits` (una fila por empresa y trigger para las nuevas), `ai_usage`, `ai_effective_limits` / `ai_reserve` / `ai_settle` (solo service role, con candado por empresa), las vistas `ai_usage_daily` / `ai_usage_status` y `messages` en Realtime.
- **[Test]** 23 pruebas con `deno test supabase/functions/_shared/ai/`, todas pasan. Usan un proveedor simulado y un registro en memoria, sin red ni llaves; **no** prueban la API real, la base de datos ni Meta.
- **[Infra]** `supabase_schema_v28.sql` aplicada el 2026-11-20 con autorización del Product Owner (`supabase db query --linked`, en una sola transacción). Verificado:
  - las 2 empresas tienen fila de límites;
  - los 2 modelos están cargados;
  - RLS está activa en las 3 tablas;
  - `authenticated` no puede ejecutar `ai_reserve`/`ai_settle`/`ai_effective_limits` ni insertar en `ai_usage`;
  - `messages` y `ai_responses` están en Realtime.

  Prueba funcional dentro de una transacción con rollback (sin dejar datos): una reserva de $5 es rechazada por `presupuesto_diario`, un modelo inexistente por `modelo_inactivo`, y una reserva válida liquidada con 2,500 tokens de entrada y 300 de salida registra `cost_usd = 0.0004`.
- **[Pendiente]** Desplegar `meta-webhook` (`--no-verify-jwt`) y `generar-calendario` cuando exista `ANTHROPIC_API_KEY`. Mientras tanto, producción sigue con Groq. Panel de consumo (E3) pendiente.

## 2026-11-24 — Producto: seguidores desde Meta y metas por periodo

- **[Feature]** `supabase_schema_v30.sql`:
  - **`social_channels.meta_channel`:** liga cada canal con su red. Los canales existentes se ligan por nombre y se crean los que faltan para empresas con Meta conectado.
  - **`meta_followers_at()`:** seguidores en una fecha. Facebook toma `page_follows` diario. Instagram toma la foto `followers_count`; antes de la primera foto lo estima restando `follower_count` y lo marca como estimado.
  - **`follower_totals`:** toma la cifra de Meta en canales ligados y conserva el registro manual en los demás. Columna nueva `source`.
  - **`follower_goals`:** agrega `start_date`, `end_date` y `name`. Ya no hay unique por canal, así que se permiten varias metas por periodo. Meta total y/o ganancia, al menos una.
  - **`follower_goals_progress`:** avance dentro del periodo, `estado` (activa, futura o terminada) y fuente. Si un canal ligado no tiene datos de Meta, sigue con sus registros manuales.
  - **Vistas:** ahora son `security_invoker`.
- **[Feature]** UI:
  - **"Seguidores actuales":** muestra la cifra de Meta con su fecha y el avance de cada meta en curso del canal.
  - **Formulario de metas:** nombre, periodo con atajos (este mes, 30 o 90 días, trimestre, año), sugerencia de la cifra faltante a partir de los seguidores actuales y confirmación antes de eliminar.
  - **Lista de metas:** agrupada por estado, con el ritmo diario necesario para cumplirla.
  - **Colaborador:** ve solo las metas en curso.
  - **Reporte manual:** ya no ofrece los canales que se actualizan desde Meta.
- **[Feature]** `meta-insights` crea el canal ligado si la empresa no lo tiene.
- **[Infra]** Aplicado con autorización del Product Owner: v30 vía `db query --remote`, `meta-insights` desplegada (`--no-verify-jwt`, 401 sin autorización) y frontend publicado. Resultados en producción iguales a los de la prueba en seco.
- **[Verificado]** Prueba en seco de v30 en una transacción revertida:
  - Meta de Facebook de La Casa del Centro: 3 858 de 3 983, inicio 3 856, +2 de +125.
  - "ta camaron" conserva sus cifras manuales: Instagram 2 829, +56.

## 2026-11-21 — Producto: estadísticas de Meta, fase 2 (panel)

- **[Feature]** Tarjeta **📊 Estadísticas de Meta** al inicio de la pestaña Seguidores (`empresa.html` y `directivo.html`), módulo `js/shared/metaInsights.js`:
  - **Filtros:** red (Ambas / Facebook / Instagram) y periodo (7 / 30 / 90 días).
  - **Tarjetas por red:** visualizaciones, alcance, interacciones, nuevos seguidores, video (FB) y visitas al perfil (IG), con el % contra el periodo anterior. Ese % solo aparece si el periodo anterior tiene al menos el 90% de los días. El alcance se muestra como promedio diario, porque sumar alcances únicos contaría dos veces a las mismas personas.
  - **Gráfica:** visualizaciones por día en SVG propio, con línea guía y tooltip, y tabla accesible.
  - **Barras:** visualizaciones de Instagram por tipo de contenido.
  - **Mejor contenido:** miniaturas asignadas vía DOM, enlace con `noopener noreferrer`.
  - **Actualizar ahora:** invoca `meta-insights` con la sesión.
- **[Verificado]** Probado localmente con los datos reales de la empresa 2 a 1000 px y 390 px (sin scroll horizontal) y con el tooltip. Paleta de 2 series validada (`#2a78d6`/`#eb6834`, todo PASS).

## 2026-11-21 — Producto: estadísticas de Meta, fase 1 (captura de datos)

- **[Feature]** `supabase_schema_v29.sql` (renumerado: `v28` es el motor de IA de otra rama de trabajo). Tabla `meta_insights_daily`: una fila por empresa, canal, métrica, desglose y día. Tabla `meta_content_insights`: cifras por publicación. En ambas lee solo la empresa y escribe solo service role. Ejecución diaria con `pg_cron` + `pg_net` a las 09:15 UTC. El secreto del cron se genera dentro de Vault y la función lo valida con `cron_secret_ok()`, que solo puede ejecutar service role.
- **[Feature]** Edge Function `meta-insights` (`--no-verify-jwt`, valida cron secret o sesión + `my_companies()`):
  - **Facebook:** `page_media_view`, reproducciones de video, seguidores, follows/unfollows y más. La primera corrida trae 90 días.
  - **Instagram:** `views`, `reach`, interacciones y `follower_count`. Incluye `views` y `reach` desglosados por **seguidores contra no seguidores** y `views` por **tipo de contenido**. La primera corrida trae 30 días, el máximo de Meta.
  - **Publicaciones:** las últimas 30 de cada canal, con sus métricas.
  - **Métricas no disponibles:** si Meta rechaza una métrica, el resto se guarda igual y la respuesta la reporta en `no_disponibles`.
- **[Infra]** Aplicado 2026-11-21, con autorización del Product Owner:
  - **Meta:** `read_insights` e `instagram_manage_insights` agregados a los casos de uso. La configuración `1683981806659523` quedó con 8 permisos. La Casa del Centro se reconectó con ambos permisos.
  - **Base de datos:** `v29` vía `db query --remote` (tablas, políticas, cron `meta-insights-diario` y secreto en Vault verificados).
  - **Función:** `meta-insights` desplegada con `--no-verify-jwt`. Rechaza con 401 las llamadas sin secreto o con secreto incorrecto.
- **[Verificado]** Primera corrida para la empresa 2:
  - **Facebook:** 811 filas, 90 días.
  - **Instagram:** 433 filas, 29 días.
  - **Publicaciones:** 30 por canal.
  - **Contra Meta:** `page_media_view` del 21 oct al 19 nov = **113 952**, idéntico al panel de Meta. `page_video_views` da 8067 contra 7950 "reproducciones de 3 s" en Meta, una definición cercana pero no idéntica.
  - **No disponibles en Meta:** `views`/`reach` por `follower_type` día por día, `page_video_views_unique` y `post_impressions_unique`. El desglose por `media_product_type` sí llega.
  - **Empresa 1:** su conexión antigua tiene un token inválido ("user logged out") y necesita reconectarse.
- **[Pendiente]** Fase 2: panel en "Seguidores". Desglose seguidores/no seguidores de Instagram con otro periodo (`timeframe`).

## 2026-11-20 — Producto: Social AI Hub, nombres de contactos de Instagram

- **[Fix]** Casi todos los contactos de Instagram aparecían como "Contacto sin nombre": el webhook pedía `first_name,last_name`, campos que solo existen en Messenger. Helper nuevo `supabase/functions/_shared/metaNombres.ts`: Instagram → `name`/`username`, Messenger → `first_name`/`last_name`. Si no hay perfil, usa como respaldo los `participants` de la conversación. Nunca inventa un nombre.
- **[Feature]** `meta-sync-conversation` con `rellenar_nombres`: completa por lotes de 40, con cursor `antes_de`, el nombre de los contactos de la empresa que no lo tienen. La bandeja lo llama una vez por sesión al abrir el Social Hub. También completa `customer_identities.display_name`.

## 2026-11-20 — Producto: Social AI Hub, imágenes e historial de Meta

- **[Feature]** Adjuntos: `meta-webhook` y la nueva `meta-sync-conversation` descargan imágenes, video, audio y archivos de Messenger/Instagram y los guardan en el bucket privado `social-media` (`supabase_schema_v27.sql`). Las URLs de Meta caducan, por eso no se guardan tal cual. `messages.media_url` guarda la ruta en el bucket. La bandeja pide URLs firmadas, y el RLS de Storage limita la lectura a la empresa dueña. Helper compartido: `supabase/functions/_shared/metaMedia.ts`.
- **[Feature]** Historial: `meta-sync-conversation` trae de la Conversations API los **últimos 20 mensajes** de una conversación, que es el límite de Meta. Incluye lo que el negocio escribió desde la app de Instagram/Messenger. Deduplica por `meta_message_id` y, como respaldo, por dirección + texto + hora (±3 min). Si el cliente no tenía nombre, lo completa con el nombre o `@usuario` que trae la conversación. La bandeja la llama al abrir cada conversación (una vez por sesión) y con el botón **↻ Historial**. Muestra fecha y hora en los mensajes de otros días.
- **[Fix]** Ecos (`is_echo`): Instagram entrega como evento los mensajes que envía el propio negocio. El webhook los trataba como mensajes entrantes y creaba un "cliente" con el id del negocio. Ahora se guardan como salientes en la conversación del destinatario, no reabren conversaciones resueltas y no pasan por la IA. `meta-send-message` ya no reporta error si el eco llegó antes que su propia inserción (`23505`).
- **[Fix]** `update_conversation_timestamp` (v27): `last_message_at` solo avanza. Importar mensajes antiguos ya no hunde la conversación en la bandeja.
- **[Infra]** Desplegado 2026-11-20, con autorización del Product Owner: (1) `supabase_schema_v27.sql` vía `supabase db query --remote` (verificado: bucket privado, política `social_media_select` y trigger con `greatest`), (2) `meta-webhook` con `--no-verify-jwt`, `meta-sync-conversation` y `meta-send-message`, (3) frontend publicado. El webhook sigue respondiendo 403 a un token incorrecto y a un payload sin firma, y `meta-sync-conversation` responde 401 sin sesión.

## 2026-11-15 — Producto: Social AI Hub, correcciones H1–H3 (desplegado 2026-11-20)

- **[Fix]** **H1**: las sugerencias de IA dejan de guardarse como mensajes salientes que nunca se enviaron. Tabla nueva `ai_responses` (`supabase_schema_v26.sql`). `meta-webhook` crea ahí la `propuesta`, y `meta-send-message` la marca `aprobada` o `editada` cuando el agente la usa y envía. Las sugerencias antiguas se marcan con `messages.legacy_ai_suggestion` y se copian como `legacy`, **sin borrar nada**. La bandeja ya no las muestra como enviadas, y una conversación cuyo último mensaje real es del cliente vuelve a aparecer como pendiente.
- **[Sec]** **H2**: se eliminó `messages_insert` y el permiso de inserción del navegador sobre `messages`. Responder sigue disponible para todo miembro con acceso, a través de `meta-send-message`, que ahora guarda con service role y solo después de que Meta aceptó el envío. Si Meta acepta pero falla el guardado, la función ya no responde "error" por un mensaje que sí llegó.
- **[Sec]** **H3**: `analizarConIA` separa instrucciones (`system`) y mensaje del cliente (`user`), usa modo JSON de Groq, recorta a 2000 caracteres, descarta sugerencias de más de 1000, valida la respuesta HTTP de Groq y prohíbe inventar precios, horarios, direcciones o promociones mientras no exista base de conocimientos. Registra modelo, tokens y latencia por sugerencia (base de las analíticas de costo).
- **[Fix]** `socialHub.js`: el Realtime comparaba `window._convAbierta` (texto) con `conversation_id` (número) con `===`, así que un mensaje nuevo nunca se agregaba al chat abierto. Ahora se comparan como texto. Además escucha `ai_responses` para mostrar sugerencias nuevas sin recargar.
- **[Infra]** Desplegado en este orden, a petición del Product Owner: (1) `meta-send-message` v10 (2026-11-20 00:03), (2) `supabase_schema_v26.sql` ejecutado en una transacción vía `supabase db query --linked`, (3) `meta-webhook` v13 con `--no-verify-jwt` (igual que antes), (4) frontend publicado. Verificado:
  - 0 sugerencias antiguas que migrar (0 marcadas = 0 copiadas);
  - en `messages` solo queda `messages_select`;
  - `authenticated` no puede insertar en `messages` ni en `ai_responses`;
  - RLS activo en `ai_responses`;
  - el webhook sigue rechazando con 403 un token de verificación incorrecto y un payload sin firma.

  `DATABASE.md` documenta `messages` y `ai_responses`.
- **[Hallazgo]** La publicación `supabase_realtime` solo incluía `invites`: `messages` nunca estuvo en ella, así que las actualizaciones en vivo de la bandeja (`suscribirseAMensajesNuevos`) no recibían eventos. `v26` agregó `ai_responses`; `messages` sigue fuera, pendiente de decisión.

## 2026-11-15 — Documentación

- **[Docs]** `ADR-022` — respuesta automática de IA en Social AI Hub como excepción acotada a Human in the Loop (decisión D1 de `MPS-002-003`). La aprobación humana pasa de "por mensaje" a "por política": activación solo por `company_admin`, solo respuestas a mensajes entrantes, solo con conocimiento publicado y vigente, validación de cifras por código, solo dentro de 24 h sin `HUMAN_AGENT`, pausa de emergencia revisada antes de cada envío, interruptor global y registro completo (21 salvaguardas). Salvaguarda 19 revisada por el Product Owner: la IA **no** se presenta como asistente virtual por defecto (opción `disclose_ai` por empresa, apagada), pero nunca afirma ser humana si el cliente lo pregunta. Notas de alcance agregadas en `MPS-002-000` §4, `05C-AI-GOVERNANCE.md` §6, estado de `ADR-009` y `ADR-INDEX.md`, sin reescribir el texto original de esos principios. Ningún cambio de código ni de esquema.

## 2026-11-13 — Documentación

- **[Docs]** `MPS-002-003-AI-CUSTOMER-SERVICE-KNOWLEDGE-CENTER.md` — Fase 1 (auditoría + propuesta) del módulo AI Customer Service & Business Knowledge Center: reconciliación de las 14 tablas propuestas con el esquema real (se extienden `conversations`/`messages`, se proponen 7 tablas nuevas), RAG sobre `pgvector` + texto completo en español aislado por `company_id`, flujo del motor con validación de salida por código, plan en 11 fases, costos y riesgos. Hallazgos nuevos: sugerencias de IA guardadas como mensajes salientes (H1), `messages_insert` abierto a cualquier miembro (H2), prompt inyectable (H3), `HUMAN_AGENT` en todos los envíos (H4). Señala conflicto entre el modo automático pedido y el principio *Human in the Loop* de `MPS-002-000` (requiere ADR-022). Ningún cambio de código ni de esquema.

## 2026-11-13 — Meta: app migrada a Dunihub y publicada

- **[Configuración]** La app de Meta `1011783041707142` (Marketing Activity Hub Pro) se movió del portfolio "Marketing Activity Hub Pro" (sin verificar) al portfolio **Dunihub** (`1808506603863289`, verificado a nombre de Carlos Daniel Hernandez Padilla), a petición del Product Owner. Carlos Hernandez se agregó como administrador de la app. El identificador de la app, los webhooks, el inicio de sesión y las conexiones existentes no cambian.
- **[Configuración]** App **publicada**: Meta ya puede entregar webhooks reales de las páginas administradas por los roles de la app (CDC, Tacamaron). Las páginas de clientes externos siguen necesitando App Review de `pages_messaging` e `instagram_manage_messages`.
- **[Pendiente]** `privacidad.html` todavía nombra como responsable a Miguel Ángel Hernández Padilla; debe coincidir con el negocio verificado antes de App Review.

---

## 2026-11-07 — Producto: aviso de privacidad publicado

- **[Producto]** `privacidad.html`: aviso de privacidad integral, publicado a petición del Product Owner para poder publicar la app de Meta (requisito de Meta). Excepción explícita a `CLAUDE.md` §6; queda pendiente la revisión de un abogado (lista en el borrador privado `docs/legal/`). Incluye la sección `#eliminar-datos`, que sirve como URL de instrucciones de eliminación de datos para Meta. El enlace "Privacidad" del pie de `index.html` ya apunta ahí.
- **[Producto]** `assets/mahp-icon-1024.png`: ícono cuadrado de la app para Meta, basado en el logo de MAHP.
- **[Hallazgo]** Meta no entrega webhooks reales (ni siquiera de administradores o evaluadores) mientras la app no esté publicada: por eso Social Hub no recibe mensajes. El objeto Instagram de Webhooks tampoco tenía URL ni suscripción a `messages`.

---

## 2026-11-07 — Producto: corrección al conectar Facebook

- **[Producto]** "Conectar con Facebook" fallaba con "Error validating verification code… redirect_uri". El `code` que entrega `FB.login` queda ligado a un `redirect_uri` interno del SDK que el servidor no puede repetir. Ahora el navegador envía el token corto de usuario y `meta-oauth` comprueba con `debug_token` que pertenece a la app de MAHP antes de cambiarlo por uno largo. Los tokens largos y los de página siguen solo en el servidor. Si `/me/accounts` no devuelve páginas (pasa con páginas de un portfolio comercial), se leen las elegidas en la ventana de Meta desde `granular_scopes`.

---

## 2026-11-03 — Producto: Conexiones sociales en Social Hub

- **[Producto]** Cuadro "Conexiones sociales" en Social Hub (`js/shared/conexionesSociales.js`) y Edge Function `meta-oauth`: el admin de la empresa conecta, verifica y desconecta su página con Facebook Login for Business (`MIP-002` §8). Conectar suscribe la página al webhook y agrega el Instagram vinculado si existe. Esquema `supabase_schema_v25.sql`.
- **[Producto]** `meta-send-message` pasa de Graph API `v19.0` a `v26.0` en el código. **Pendiente de desplegar**: el editor del panel de Supabase no muestra su código real, así que debe hacerse con la CLI.
- **[Docs]** `MIP-003-META-PUBLICACION-Y-ONBOARDING.md`: propuesta para reducir la fricción de Instagram, preparar App Review y cumplir los requisitos de publicación. Pendiente de aprobación. `MIP-002` §8.7: IDs y ajustes de la app de Meta. `MIP-003` §2.5 corrige la recomendación de Instagram Login: el panel de Meta la marca como legacy y pide app publicada para webhooks. Borrador de aviso de privacidad, a petición del Product Owner, fuera del repositorio publicado hasta su revisión. Se corrige la sugerencia de usar testers para clientes: Meta solo los permite para empleados o personas con acuerdo.

---

## 2026-10-31 — Diseño: Conexiones sociales en autoservicio

- **[Producto]** Pestaña Equipo: el botón "Revocar" ya no aparece en la fila del propio admin.
- **[Docs]** `MIP-002` §8 (Fase B, aprobada): cuadro "Conexiones sociales" en Social Hub, Edge Function `meta-oauth`, los 8 estados de conexión y `supabase_schema_v25.sql` (escrito, **todavía no aplicado**). Hallazgos: falta el permiso `pages_manage_metadata` para suscribir webhooks, `meta-send-message` usa Graph API `v19.0` (fuera de soporte) y la cuenta de revisor de Meta no tiene perfil en MAHP. Queda abierta la decisión del tipo de token (§8.6).

## 2026-10-31 — Producto: una cuenta, varias empresas

- **[Producto]** `supabase_schema_v24.sql` + `ADR-021`: una misma cuenta puede pertenecer a varias empresas con un rol distinto en cada una (tabla `company_memberships`). Hay un selector de empresa en el encabezado, que solo aparece con más de una empresa. Origen: el admin de "La Casa del Centro" debía ser una cuenta que ya era director de "ta camaron", y la invitación quedaba ⏳ para siempre.
- **[Producto]** Invitar a un correo que ya tiene cuenta lo agrega a la empresa al momento. `v24` aplica también las invitaciones que ya estaban atascadas.
- **[Producto]** "Revocar" en la pestaña Equipo quita el acceso solo a esa empresa; en el Panel Super Admin lo quita de toda la plataforma. La lista de usuarios del Super Admin muestra todas las empresas de cada cuenta.
- **[Seguridad]** Se cierra un hueco de `profiles_update` (`v2`): cualquier usuario autenticado podía cambiar su propio `role` (incluido `super_admin`), `company_id` o `active`. Ahora lo bloquea el trigger `guard_profile_update`.
- **[Seguridad]** La autorización de edición de avances (`detalleTarea.js`) valida el rol del director **en la empresa de esa tarea**, no el de su empresa activa (antes un director de otra empresa podía autorizar).
- **[Docs]** `MIP-002`: el esquema de conexiones de Meta pasa de `v24` a `v25`.

## 2026-07-12 — Documentación (8)

- **[Docs]** `MIP-001-META-GRAPH-API-INTEGRATION.md` — primer documento de la serie nueva **MIP (MAHP Integration Platform)**: arquitectura completa de integración con Meta Graph API para el MVP de Social AI Hub (Facebook Pages, Messenger, Instagram Business/Direct). 11 componentes desacoplados detrás de un Meta Integration Gateway único (principio de desacoplamiento verificado explícitamente), modelo de autenticación OAuth con renovación automática, permisos de mínimo privilegio (`pages_manage_posts` excluido a propósito por no tener uso real), webhooks idempotentes sobre la cola ya existente (`ADR-008`), modelo canónico de conversación channel-agnostic, y aplicación directa de `ADR-017` para el modelo de cliente (sin re-decidirlo). **Hallazgo verificado con fuentes técnicas reales**: la etiqueta `HUMAN_AGENT` de Meta extiende la ventana de respuesta a 7 días para mensajes con origen humano — resuelve, sin rediseño, la [HIPÓTESIS] de la ventana de 24h arrastrada desde `MPS-002-001`. Dos hallazgos de coherencia menores señalados: la lista de dependencias del documento de fase citaba ADR hasta `013` (ya existen hasta `020`) y CCEC como rango `001→005` continuo (`CCEC-002`/`003` nunca existieron). Ningún ADR nuevo requerido — todo lo necesario ya estaba decidido. Engineering Maturity 86% / Implementation Maturity 14%. Recomendación: **Aprobar con observaciones** (verificar la ventana de Meta con el equipo técnico antes de construir). Aprobado por el Product Owner. No avanzar a MIP-002 (WhatsApp Cloud API) sin nueva aprobación.

## 2026-07-12 — Documentación (7)

- **[Docs]** `MPS-002-002-FUNCTIONAL-SPECIFICATION.md` — especificación funcional completa de Social AI Hub: 15 módulos funcionales, 15 casos de uso, 16 reglas de negocio, 9 roles funcionales, 7 máquinas de estado, validaciones, manejo de errores, KPIs, y el primer **backlog real** de todo `/docs` (8 épicas, ~145 story points, 4 sprints) con matriz de trazabilidad completa. Usa el formato oficial de `MES-001` (Engineering Maturity 96% / Implementation Maturity 2%, separados) en vez del "Enterprise Readiness Score" combinado que pedía el documento de fase — desviación señalada explícitamente, no aplicada en silencio. Tras revisión del Product Owner, se resolvieron 3 decisiones funcionales pendientes y se creó una cuarta por iniciativa del propio Product Owner, todas como ADR nuevas: `ADR-017` (Unified Customer Identity Model — un cliente, múltiples identidades de canal), `ADR-018` (AI Assisted Tagging — etiquetas en 3 estados `Suggested`/`Confirmed`/`Locked`), `ADR-019` (Intelligent Conversation Routing — transferencia automática por motor de reglas, nunca solo inactividad), `ADR-020` (MAHP Lightweight CRM Boundary — el límite "no somos un CRM" elevado a principio arquitectónico permanente, supersede la propuesta más estrecha del catálogo de campos). Actualizados en el mismo cambio: `MPS-002-001` §14 (decisión de identidad ya resuelta), `MPS-002-002` (CU-06, CU-11, RN-16 nueva, EAR, PRC, Entregable Final). Recomendación final: **Aprobado**, sin observaciones abiertas más allá de la ventana de 24h de Meta heredada.

## 2026-07-12 — Documentación (6)

- **[Docs]** `MES-001-ENGINEERING-CONSTITUTION.md` — primer documento de la serie **MES (MAHP Engineering Standards)**, máxima autoridad técnica del proyecto, rigiendo retroactivamente MDS/MPS/ADR/CCEC. 20 principios de ingeniería, 16 etapas de desarrollo, 9 Quality Gates con **política de proporcionalidad vinculante** (nunca los 9 en un cambio pequeño). Tras revisión del Product Owner, se incorporaron 6 decisiones más la propuesta de un nuevo estándar:
  1. **CCEC redefinido oficialmente** como *Cross-Cutting Enterprise Capabilities* — resuelve la contradicción con la definición original ("capacidades compartidas"); aplicado también a `CCEC-001`/`004`/`005`.
  2. **Enterprise Readiness dividida en dos métricas independientes**: Engineering Maturity (calidad de diseño, **88%**) e Implementation Maturity (cuánto está realmente construido, **28%**) — nunca combinadas en un solo número.
  3. **Observabilidad confirmada como no-inconsistencia** bajo la nueva `ADR-016` (Progressive Infrastructure Strategy).
  4. **7 Estados de Madurez oficiales** (`Proposed`→`Deprecated`) que formalizan, con más granularidad, la convención [EXISTE]/[FUTURO]/[PARCIAL] — aplican a documentos nuevos desde ahora; re-etiquetar los 90+ existentes queda como decisión de priorización futura, no ejecutada en este cambio.
  5. **Quality Gates proporcionales elevados a política vinculante**, con tabla explícita por tamaño de cambio.
  6. **Project Reality Check (PRC)** — nueva tercera sección obligatoria (7 preguntas) para documentos grandes, propuesta por el Product Owner tras esta misma revisión; aplicada a `MES-001` como primer ejemplo de referencia.
  
  Agrega `ADR-016`. Recomendación final de la Enterprise Architecture Review: **Aprobado** (sin observaciones abiertas).

- **[Docs]** `MES-001-ENGINEERING-CONSTITUTION.md` — primer documento de la serie **MES (MAHP Engineering Standards)**, máxima autoridad técnica del proyecto, rigiendo retroactivamente MDS/MPS/ADR/CCEC. 20 principios de ingeniería, ciclo oficial de desarrollo de 16 etapas, 9 Quality Gates (con nota de proporcionalidad explícita para no contradecir el principio de simplicidad al tamaño actual del equipo), reglas oficiales por 20 categorías, y una Enterprise Readiness Score honesta: **57/100**, con Documentación (9/10) como el punto más fuerte y Observabilidad (2/10) como el más débil — diseñada por completo en `CCEC-004`, sin una sola línea implementada. **Hallazgo de coherencia real, no resuelto unilateralmente**: el documento de fase define CCEC como "Compliance, Cybersecurity & Enterprise Compliance", distinto de la definición ya vigente y usada en 8 documentos ("capacidades compartidas por todo el sistema") — queda como decisión pendiente del Product Owner. Recomendación de la Enterprise Architecture Review: **Aprobar con observaciones**. Sin avanzar a la siguiente fase hasta aprobación explícita.

## 2026-07-12 — Documentación (5)

- **[Docs]** `MPS-002-001-CONVERSATION-INTELLIGENCE-ENGINE.md` — blueprint funcional del corazón de Social AI Hub: ciclo de vida completo de una conversación (18 etapas), Business Intent Engine (10 intenciones), motores de clasificación/priorización/recomendaciones/aprendizaje, 12 eventos del sistema, integración con 9 componentes del ecosistema, 6 diagramas. Reutiliza sin excepción la infraestructura de IA (`ADR-007`) y automatización (`09A`/`09B`/`08F`) ya existente — el CIE no es un motor paralelo. Marca explícitamente como **[HIPÓTESIS]** la ventana de 24 horas de Meta para responder sin restricciones, sin verificar contra documentación oficial vigente, señalada como la verificación más urgente antes de `MPS-002-002`. Agrega `ADR-013` (CIE como cadena de eventos, no motor independiente), `ADR-014` (Explainable AI obligatorio) y `ADR-015` (aprendizaje sin entrenamiento de modelos propietarios) — las tres nacieron como propuestas en el entregable final y se aceptaron tras aprobación explícita del usuario.

## 2026-07-12 — Documentación (4)

- **[Docs]** `MPS-002-000-PRODUCT-CONSTITUTION.md` — primer documento de la serie nueva **MPS (MAHP Product Specifications)**, constitución de producto de Social AI Hub: misión, visión a 4 horizontes, 15 principios de diseño explicados (qué/por qué/cómo/ejemplo), filosofía de producto, y — el hallazgo más relevante de esta fase — límites explícitos frente a CRM, reforzando (no contradiciendo) la identidad ya declarada de MAHP ("no es un CRM", `01-IDENTIDAD-DEL-PRODUCTO.md` §1, `06J-FUTURE-MODULES.md` §1). Documenta la relación con los 11 sistemas del ecosistema pedidos por la fase. Agrega `ADR-010` (Meta como primer canal, núcleo channel-agnostic) y `ADR-012` (conversaciones como activos de negocio con límites); `ADR-011` se documenta explícitamente como no creado, para no duplicar `ADR-007`/`ADR-009`. Sin avanzar a `MPS-002-001` (Functional Specification) hasta aprobación.

## 2026-07-12 — Documentación (3)

- **[Docs]** Cuatro ajustes a `MEM-002-001-SOCIAL-AI-HUB-VISION.md`, pedidos explícitamente antes de subir a git: (1) integración oficial con Community Manager Advisor (`05A-AI-AGENTS.md` #11 actualizado — deja de ser "agente independiente esperando integración" y pasa a depender formalmente de `MEM-002-001`); (2) alcance de MVP fijado a **Meta Graph API únicamente** (Facebook Pages, Instagram Business, Messenger) en vez de "el canal con más demanda"; (3) nueva capacidad transversal `CCEC-005-PRIVACY-AND-COMPLIANCE.md` — marco técnico (no legal) para datos de clientes finales, con las preguntas exactas que un abogado real debe resolver antes de MEM-002-002; (4) `ADR-009` — primer ADR **prospectivo** de la serie (los 8 anteriores eran retroactivos), estableciendo Social AI Hub como módulo nativo del ecosistema, no componente aislado.

## 2026-07-12 — Documentación (2)

- **[Docs]** `MEM-002-001-SOCIAL-AI-HUB-VISION.md` — primer documento de una serie nueva, **MEM (MAHP Enterprise Modules)**, distinta de MDS (plataforma)/CCEC (capacidades compartidas)/ADR (decisiones): diseña un módulo de producto vendible de principio a fin. Social AI Hub es la bandeja de comunicación omnicanal (Meta/WhatsApp/etc.) que activa capacidades ya diseñadas pero nunca conectadas — el agente Community Manager Advisor (`05A-AI-AGENTS.md` #11, hoy bloqueado por falta de integración real) y las integraciones de mensajería ya catalogadas (`06F-INTEGRATIONS.md`, `08C-INTEGRATIONS-CATALOG.md`). Incluye visión a 4 horizontes, 7 perfiles de cliente, 50 casos de uso, análisis de 8 competidores (Meta Business Suite, HubSpot, Zendesk, ManyChat, Respond.io, Intercom, Freshdesk, Salesforce Service Cloud), roadmap de 6 fases y riesgos con mitigación. Señala un prerrequisito legal no resuelto (privacidad de datos de clientes finales) antes de avanzar a MEM-002-002 (Functional Blueprint, no iniciado). Sin avanzar a la siguiente fase hasta aprobación explícita, conforme a las reglas de MEM-002-001.

## 2026-07-12 — Producto

- **[Feat]** `v19`: cerrado el gap de auditoría más urgente identificado en toda la serie de documentación — la impersonación de `super_admin` (entrar al panel operativo de una empresa vía `?company_id=`) ahora queda registrada en `audit_log` (evento `impersonacion_iniciada`). Función `security definer` `log_impersonation_start()` (mismo patrón que `soft_delete_actividades()`, `v18`), invocada desde `js/empresa.js` al detectar impersonación activa. Pendiente de aplicar por el usuario en el SQL Editor.

## 2026-07-12 — Documentación

- **[Docs]** Creada la serie **ADR** (Architecture Decision Records) — `ADR-INDEX.md` + `ADR-001` a `ADR-008`, capturando retroactivamente el razonamiento (contexto, alternativas descartadas, consecuencias) de las decisiones arquitectónicas fundacionales ya vigentes: multi-tenancy por columna, Supabase como backend completo, frontend vanilla sin framework, esquema versionado por archivo, soft delete por defecto, `security definer` para identidad, IA vía Edge Function proxy, y cola sobre Postgres+`pg_cron`. Cierra el hallazgo señalado en MDS-012.

- **[Docs]** Reconstruido el índice y la tabla "Documentos relacionados" de `PROJECT-BLUEPRINT.md`, desactualizados desde MDS-005 (señalado de forma independiente en MDS-008, MDS-009 y MDS-010, resuelto en MDS-012). Los 32 capítulos ahora referencian correctamente los ~90 documentos de `/docs`, agrupados por fase (MDS-002 a MDS-012, CCEC, ADR). Corregidos además dos capítulos (6 y 7-8) que decían "desarrollo pendiente" cuando en realidad ya estaban desarrollados en `VISION.md`/`01-IDENTIDAD-DEL-PRODUCTO.md` desde MDS-002.

- **[Docs]** MDS-012 "Enterprise Product Strategy, Roadmap & Business Growth Blueprint": 10 documentos nuevos (`11-ENTERPRISE-PRODUCT-STRATEGY.md` + `11A`–`11I`) — **cierre de la serie completa MDS-001 a MDS-012**. Unifica visión, roadmap por 5 fases (MVP → Enterprise), crecimiento comercial, expansión internacional, monetización (incluye programas nuevos para agencias/franquicias/partners), innovación, los tres horizontes de evolución de IA, gestión de riesgos consolidada, métricas estratégicas y visión a 10 años. Formaliza por primera vez valores del producto y criterios oficiales para incorporar nuevas funcionalidades (`11` §3, §20). Hallazgo de esta fase: la serie de documentos ADR (Architecture Decision Records) mencionada como dependencia contextual no existe todavía — señalado, no creado sin aprobación, mismo criterio usado con `CCEC-001`/`CCEC-004`. Incluye auditoría de coherencia completa contra los 79 documentos previos de `/docs` — sin duplicidades ni contradicciones nuevas detectadas; hereda sin resolver (por exceder su alcance) el índice desactualizado de `PROJECT-BLUEPRINT.md` y la decisión de modelo de organización/sucursales bloqueada desde MDS-003.

- **[Operación]** Implementado respaldo semanal automatizado de los datos de MAHP, como mitigación inmediata al hallazgo de plan Free/sin backups (ver entrada siguiente). Script Python (`C:\Users\MIGUEL\Supabase-Backups\backup_mahp.py`, fuera del repositorio de git) exporta las 15 tablas del schema `public` a CSV vía conexión directa a Postgres, sin depender de `pg_dump`/Docker (no disponibles en este equipo). Tarea programada de Windows (`MAHP_Backup_Semanal`) lo ejecuta todos los lunes a las 9am y borra automáticamente respaldos con más de 15 días. Primer respaldo verificado exitosamente el 2026-07-12. Detalle completo en `10E-BACKUP-AND-DISASTER-RECOVERY.md` §6.

- **[Docs][Hallazgo]** Confirmado directamente en el panel de Supabase: el proyecto de MAHP está en **plan Free**, con **Point in Time Recovery deshabilitado** — el plan Free no incluye backups automáticos gestionados de ningún tipo (a diferencia de lo asumido en `02-ENTERPRISE-SYSTEM-ARCHITECTURE.md` §10, que esperaba al menos backup diario). Es el riesgo operativo confirmado más serio de todo `/docs` hasta ahora: hay una empresa cliente con datos reales en producción sin ninguna red de seguridad de respaldo. Actualizados `10E-BACKUP-AND-DISASTER-RECOVERY.md` y `10-ENTERPRISE-SAAS-PLATFORM.md` §7 con el dato real. Pendiente: decisión del usuario entre upgrade a plan Pro o mantener la mitigación provisional ya implementada.

- **[Docs]** MDS-011 "Enterprise SaaS Platform, Operations & Multi-Tenant Blueprint": 10 documentos nuevos (`10-ENTERPRISE-SAAS-PLATFORM.md` + `10A`–`10I`) — modelo multi-tenant operativo (extiende `07H` sin redefinirlo), planes/suscripciones/licenciamiento (completa el diseño ya conceptual de MDS-003), modelo de organización/sucursales (hereda la misma decisión bloqueada desde MDS-003, no la resuelve), excelencia operativa, backup y recuperación ante desastres, SLO, estrategia de despliegue, operación de soporte y estrategia de crecimiento. Primera fase que consume `CCEC-001`/`CCEC-004` en vez de redefinir auditoría/observabilidad, tal como exigía su propio documento de dependencias. Hallazgo con acción inmediata (no condicionada a crecimiento futuro): `10E-BACKUP-AND-DISASTER-RECOVERY.md` §2 señala que el nivel real de backup/PITR contratado en Supabase nunca se ha confirmado ni documentado — pendiente de verificación directa por el usuario.

- **[Docs]** CCEC-001 "Enterprise Audit Platform" y CCEC-004 "Observability Platform": 8 documentos nuevos (`CCEC-001-ENTERPRISE-AUDIT-PLATFORM.md` + 3 anexos, `CCEC-004-OBSERVABILITY-PLATFORM.md` + 3 anexos) — primera iniciativa de tipo CCEC (Capacidad Compartida entre todo el sistema, distinta de un MDS de producto y de un ADR de decisión puntual). Surge directamente de MDS-011, que declaraba depender de ambos documentos sin que existieran; en vez de crearlos a ciegas, se propuso su alcance a partir de los gaps ya señalados de forma independiente en MDS-008/009/010 (impersonación de `super_admin` sin auditar, cobertura parcial de eventos administrativos, ausencia de observabilidad de datos/eventos/workflows/notificaciones) y se aprobó antes de escribir contenido. Consolida en una sola capacidad lo que 4 documentos previos habían señalado por separado, con guía explícita de integración para que MDS-012 en adelante no vuelva a redefinir el concepto.

- **[Docs]** MDS-010 "Enterprise Automation & Workflow Orchestration Platform": 10 documentos nuevos (`09-ENTERPRISE-AUTOMATION-PLATFORM.md` + `09A`–`09I`) — motor de workflows, motor de reglas de negocio, catálogo de eventos empresariales (extiende `08F-EVENT-ARCHITECTURE.md`), plantillas reutilizables, orquestación de IA (formaliza el patrón "cadena" ya diseñado en MDS-006 sin rediseñarlo), job scheduler, flujos de aprobación, orquestación de notificaciones multicanal y gobierno de automatizaciones. Reutiliza explícitamente la infraestructura de cola (`automation_queue` + `pg_cron`) ya reservada por MDS-009 en vez de duplicarla. Hallazgo transversal: el gap de auditoría operativa se ha señalado de forma independiente en MDS-008, MDS-009 y MDS-010 — se recomienda tratarlo como proyecto propio en una fase futura.

- **[Docs]** MDS-009 "Enterprise Integration Platform & API Blueprint": 10 documentos nuevos (`08-ENTERPRISE-INTEGRATION-PLATFORM.md` + `08A`–`08I`) — estándares de API, webhooks, catálogo extendido de integraciones (20 servicios nuevos sobre los 6 ya diseñados en `06F-INTEGRATIONS.md`), developer portal, seguridad de API/OAuth, arquitectura de eventos, estrategia de SDK, versionado y marketplace. Punto de partida declarado explícitamente como no-aspiracional: hoy MAHP no tiene API pública, webhooks, SDK ni marketplace — solo PostgREST + una Edge Function (`API.md`). Toda la fase construye sobre el patrón de adaptador ya diseñado en `02-ENTERPRISE-SYSTEM-ARCHITECTURE.md` §12, con activación explícita por demanda real de cliente en cada capa, no por anticipación. Riesgo de mantenimiento entre `08F-EVENT-ARCHITECTURE.md` y la futura MDS-010 (Enterprise Automation Platform) señalado explícitamente para no duplicar la infraestructura de colas cuando se diseñe.

- **[Docs]** MDS-008 "Enterprise Data Platform & Database Blueprint": 10 documentos nuevos (`07-ENTERPRISE-DATA-PLATFORM.md` + `07A`–`07I`) — dominios de datos, gobierno, estándares de esquema, ciclo de vida, catálogo de entidades verificado contra `DATABASE.md`, seguridad y auditoría, diccionario de datos, diseño multi-tenant y calidad de datos. Ejecutada antes de MDS-009 tras detectar que ese documento (Enterprise Integration Platform) declaraba depender de MDS-008, que no existía — inconsistencia reportada y resuelta creando primero esta fase. Eleva a estándar formal el hallazgo del bug de `v18` (RLS de `UPDATE` bloqueado por política de `SELECT`) para que se prevenga en todo esquema futuro. Riesgo de seguridad nuevo identificado (no introducido, solo documentado): la impersonación de `super_admin` sobre una empresa no queda registrada en `audit_log`.

## 2026-07-12 — Producto

- **[Fix]** `v18`: corregido bug de RLS que impedía marcar `deleted_at` mediante `.update()` directo del cliente para **cualquier rol, incluido `super_admin`** — Postgres exige que la fila resultante de un `UPDATE` siga satisfaciendo las políticas de SELECT aplicables (`actividades_select` exige `deleted_at IS NULL`), así que el propio soft delete se autobloqueaba. Afectaba tanto a la opción "Eliminar" del calendario (desde `v16`, sin detectarse hasta ahora) como a la herramienta de borrado en lote del Super Admin agregada el 2026-07-09. Solución: función `security definer` `soft_delete_actividades(p_ids bigint[])`; ambos flujos ahora usan `.rpc()` en vez de `.update()` directo. Diagnóstico hecho con acceso temporal y explícitamente autorizado del usuario vía Management API token (revocado al terminar) — ver `CLAUDE.md` §4.

## 2026-07-09 — Producto

- **[Feat]** Herramienta de soporte para `super_admin`: card "Eliminar actividades pendientes" en la pestaña Calendario de `empresa.html`, visible solo para ese rol. Selección múltiple por checkbox + soft delete en lote (`update deleted_at`, mismo criterio que el resto del sistema desde `v16`) — nunca borrado físico, consistente con `DATABASE.md` §2. Corregido en el mismo cambio: sanitización con `sHtml()` de título/canal antes de insertarlos en `innerHTML` (se detectó el riesgo de XSS al escribir el componente, no llegó a publicarse sin corregir).

## 2026-07-09 — Documentación (MDS-007)

- **[Docs]** MDS-007 — creados 11 documentos de especificación funcional: `06-PRODUCT-BLUEPRINT.md` (visión funcional, mapa de módulos, flujos principales) + catálogo de **53 módulos** distribuidos en `06A-CORE-MODULES.md` (8), `06B-MARKETING-MODULES.md` (8), `06C-OPERATIONS-MODULES.md` (5), `06D-ANALYTICS-MODULES.md` (5), `06E-AI-MODULES.md` (5, enmarca funcionalmente los agentes ya diseñados en MDS-006), `06F-INTEGRATIONS.md` (6), `06J-FUTURE-MODULES.md` (10, explícitamente fuera de alcance) — 15 módulos marcados **[EXISTE]**, 2 **[PARCIAL]**, 36 **[FUTURO]**. Más `06G-BUSINESS-RULES.md` (24 reglas de negocio, la mayoría ya aplicadas como RLS/trigger real), `06H-PERMISSIONS-MATRIX.md` (matriz funcional por rol, documenta que "Aprobar" y "Exportar" no existen como capacidad en casi todo el sistema — brecha honesta, no inventada), `06I-USER-JOURNEYS.md` (8 recorridos, 2 son roles futuros bloqueados, 2 son el mismo rol en distinto momento de madurez). Ningún cambio de código — solo diseño.

## 2026-07-09 — Documentación (MDS-006)

- **[Docs]** MDS-006 — creados 6 documentos del ecosistema de IA: `05-AI-ECOSYSTEM.md` (arquitectura general, relación con usuarios/módulos, riesgos, evolución 3/5/10 años, escalabilidad del ecosistema), `05A-AI-AGENTS.md` (**catálogo de 24 agentes**, cada uno con perfil completo — solo 1 marcado **[EXISTE]**: Calendar Planner; 2 bloqueados por completo hasta que existan prerequisitos de modelo de datos: Franchise Operations Advisor y Restaurant Marketing Specialist), `05B-AI-WORKFLOWS.md` (7 flujos colaborativos con diagramas, 3 de ellos explícitamente bloqueados hoy), `05C-AI-GOVERNANCE.md` (11 capítulos de gobernanza, incluye cumplimiento normativo señalado como pendiente sin evaluación legal), `05D-AI-PROMPT-STANDARDS.md` (estructura de 5 bloques derivada del prompt real ya en producción, no inventada), `05E-AI-MEMORY-AND-CONTEXT.md` (100% diseño futuro — hoy no existe ninguna memoria entre invocaciones). Ningún cambio de código, ninguna integración de IA nueva — solo diseño.

## 2026-07-09 — Documentación (MDS-005)

- **[Docs]** MDS-005 — creados 5 documentos de diseño: `04-DESIGN-SYSTEM.md` (20 capítulos: filosofía, principios UX/UI, arquitectura visual, responsive, grid, espaciados, tipografía, color, iconografía, sombras/bordes/elevaciones, animaciones, estados, accesibilidad WCAG, modo claro/oscuro), `04A-DESIGN-TOKENS.md` (valores exactos citados del código real, más 4 escalas nuevas formalizadas: espaciado, breakpoints, z-index, duraciones), `04B-COMPONENT-LIBRARY.md` (23 componentes, cada uno marcado **[EXISTE]** o **[FUTURO]** — 6 de ellos aspiracionales: switch, sidebar, breadcrumbs, gráficas, buscadores/filtros, paginación), `04C-UX-GUIDELINES.md` (flujos, jerarquía, experiencia por rol incluyendo 2 roles futuros que requieren cambio de modelo de datos), `04D-DESIGN-PRINCIPLES.md` (15 principios + estrategia de evolución visual V1→V10). Brecha de accesibilidad de mayor prioridad detectada: el foco no se gestiona al abrir/cerrar modales. Ningún cambio de código — solo diseño.

## 2026-07-09 — Producto

- **[Fix]** `follower_logs_insert` (`supabase_schema_v17.sql`) agregó el rol `director` a la política de inserción — el formulario "Reportar cambio de seguidores" ya existía en `directivo.html` pero la política de RLS nunca incluyó ese rol, causando `new row violates row-level security policy` al intentar guardarlo. Diagnosticado corriendo consultas de solo lectura contra `pg_policies` (confirmamos también que las 16 migraciones anteriores, incluida `v16`, ya estaban aplicadas). `DATABASE.md` §5 actualizado con la política real verificada.
- **[Feat/Sec]** Soft delete implementado en `actividades` y `evidencias` (`supabase_schema_v16.sql`), primera brecha cerrada de las detectadas en MDS-003/MDS-004. Columna `deleted_at`, políticas de lectura filtran filas borradas para todos los roles, y el borrado físico quedó restringido únicamente a `super_admin` (no expuesto en la interfaz). `js/empresa.js`: "Eliminar actividad" ahora hace un `update` (pone `deleted_at`) en vez de un `delete` físico. El trigger `lock_campos_actividad_colaborador` se actualizó para que un colaborador tampoco pueda soft-borrar sus propias tareas a través de su permiso de edición. Pendiente de tu parte: correr `supabase_schema_v16.sql` en el SQL Editor de Supabase.

## 2026-07-09 — Documentación

- **[Docs]** MDS-004 — creado `docs/03-ENGINEERING-STANDARDS.md`: manual oficial de ingeniería, 20 capítulos (filosofía, flujo de desarrollo, reglas generales, convenciones de nombres/código HTML/CSS/JS/Supabase/SQL, gestión de versiones, matriz de documentación, estándares de calidad, code review, testing, seguridad, protocolo de trabajo con IA, checklist, DoD, manifiesto). Cada estándar se contrasta contra patrones reales ya presentes en el código, no contra convenciones genéricas. Aplica explícitamente el principio de Simplicidad Progresiva a testing y control de versiones (sin exigir infraestructura que el tamaño actual del proyecto no necesita). Ningún cambio de código — solo diseño.
- **[Docs]** MDS-003 — creado `docs/02-ENTERPRISE-SYSTEM-ARCHITECTURE.md`: 20 capítulos de arquitectura empresarial (principios, arquitectura general/SaaS/módulos/Core/frontend/backend/base de datos/seguridad/IA/integraciones/automatizaciones/escalabilidad/observabilidad, riesgos, roadmap arquitectónico V1→V10, 5 diagramas, checklist de validación). Introduce el principio rector de "Simplicidad Progresiva" para evitar sobre-ingeniería, define el ecosistema futuro de especialistas de IA, y detecta 2 inconsistencias entre la arquitectura actual y la visión del producto (modelo de roles no contempla agencias multi-empresa; ausencia de soft delete contradice el principio de "nada crítico se pierde"). Ningún cambio de código o Supabase — solo diseño.

- **[Docs]** MDS-002 (versión completa) — creado `docs/01-IDENTIDAD-DEL-PRODUCTO.md`: 15 capítulos (identidad ejecutiva/técnica, historia, propósito, visión a 3/5/10 años, misión, filosofía, 15 principios fundamentales, problemas que resolvemos, público objetivo con mercados actuales y futuros, propuesta de valor, personalidad de marca, manifiesto, 10 opciones de lema con recomendación, criterios de decisión, conclusión). Es ahora la **fuente autoritativa de identidad** — `PROJECT-BLUEPRINT.md` capítulos 1/3/4/5 quedan pendientes de actualizarse para apuntar aquí en vez de duplicar contenido.

## 2026-07-08 — Documentación

- **[Docs]** MDS-002 (primera versión, resumida): desarrollados los capítulos 1 (Identidad), 3 (Misión), 4 (Filosofía) y 5 (Principios del Producto) directo en `PROJECT-BLUEPRINT.md`. Capítulos 6–8 (Problemas que resuelve, Público Objetivo, Propuesta de Valor) quedaron marcados como pendientes para MDS-003 — superado por la versión completa del 2026-07-09.
- **[Docs]** Creada la estructura `/docs` con los 10 archivos definidos (`PROJECT-BLUEPRINT.md`, `VISION.md`, `ROADMAP.md`, `CLAUDE.md`, `CHANGELOG.md`, `UI-UX.md`, `IA.md`, `API.md`, `DATABASE.md`, `MODULOS.md`).
- **[Docs]** `PROJECT-BLUEPRINT.md`: índice de 32 capítulos aprobado.
- **[Docs]** `DATABASE.md`: inventario completo de tablas y vistas. Detectadas y documentadas 4 tablas/vistas de seguidores (`social_channels`, `follower_logs`, `follower_totals`, `follower_delta_by_campaign`) que existen en producción sin haber sido nunca versionadas en un `.sql` — reconstruidas por evidencia de uso en el código, marcadas como pendientes de verificación directa.
- **[Docs]** `MODULOS.md`: inventario de 22 módulos construidos + 3 diseñados-no-construidos.
- **[Docs]** `ROADMAP.md`: reorganización de las 17 fases de `FASES-APP.md` por estado real (no cronológico). Corrección importante: la Fase 12 (*"Calidad del trabajo"*) estaba marcada como "construido" en `FASES-APP.md` sin estarlo — no existe columna `quality` en `activity_updates` ni en ningún schema versionado. Corregido a "parcialmente construido".
- **[Docs]** `VISION.md`, `UI-UX.md`, `IA.md`, `API.md` redactados.

## 2026-07-08 — Producto

- **[Feat]** Landing pública (`index.html`) construida en 10 fases: estructura/nav, hero, "¿Qué es MAHP?", módulos, línea de tiempo "Cómo funciona", sección de IA de alto impacto, galería de capturas (placeholders), planes + FAQ, footer + SEO/Open Graph/manifest/favicon, auditoría final. Completamente aislada de la app autenticada (`assets/landing.css`/`.js` propios).
- **[Fix]** Corregido embed ambiguo de PostgREST en `js/shared/avances.js` (`activity_updates` → `profiles` tenía dos relaciones posibles desde que `v13` agregó `authorized_by`); la tabla de avances quedaba silenciosamente vacía.
- **[Feat]** Calendario de solo lectura agregado al dashboard del director (antes no tenía ninguna vista de calendario).
- **[Feat]** Gamificación: tabla `points_log` + 3 triggers automáticos (tarea completada, avance reportado, evidencia subida) + ranking con podio e insignias (`supabase_schema_v15.sql`).
- **[Fix]** Actividades generadas por IA no llegaban a ningún colaborador porque `publicarCalendario()` nunca asignaba `assigned_to`. Agregado selector de colaborador al publicar, más herramientas de reasignación masiva/individual para corregir actividades ya huérfanas.
- **[Feat]** Frecuencia "1 por semana" agregada al generador de IA; el rango de actividades solicitado a la IA ahora escala según la frecuencia elegida en vez de un rango fijo.
- **[Feat]** Flujo de completar tarea (bloqueo de edición + banner) y vista de historial expandible de tareas completadas con evidencias y avances, para admin y director.
- **[Feat]** Metas de seguidores por canal (`supabase_schema_v14.sql`) + tabla de avances cronológica para admin/director.
- **[Sec]** Migrada la generación de calendario con IA de una llamada directa a Groq desde el navegador (con la API key expuesta en el código) a una Supabase Edge Function que guarda la clave como secreto de servidor — la clave anterior fue revocada y rotada.
- **[Infra]** Publicado en GitHub Pages; sitio accesible sin depender de que la computadora de desarrollo esté encendida.

## Anterior a 2026-07-08

Historial completo no reconstruido retroactivamente en este changelog — consultar `FASES-APP.md` (17 fases documentadas con contexto y decisiones) y `git log` para el detalle de commits previos al primer commit rastreado en este repositorio (`862f5b1 — Initial commit: marketing calendar app with Supabase integration`).
