# RFC-006 — MAHP Intelligence OS (cerebro estratégico por empresa)

> **Fase 0: análisis de lo que existe y propuesta de fases.** No incluye código.
> Fecha: 2026-12-13. Estado: **Fases 1 (v73) y 2–5, 7, 8 (v77) construidas; la fase 6 es de la otra sesión (v72–v76)**.
> Pedido del PO: que MAHP deje de ser un generador de contenido y se vuelva un consultor estratégico de marketing. Cinco módulos (Brand Analyzer, Brand Audit, Market Positioning, Opportunity Discovery y AI Growth Advisor) más Knowledge Graph, memoria de IA y motor predictivo.

---

## 1. Conclusión principal

**Cerca de la mitad de lo que pide la visión ya existe** en producción, repartido en varios módulos:

- Manual de marca: v65.
- Investigación de mercado: v61.
- Motor de 30 estrategias: v62.
- Hashtags con Opportunity Score: v55–v59.
- Tendencias: v49–v51.
- Predictivo y medición: v52–v54.
- Oportunidades IA: v67–v68.
- Aprendizaje de respuestas: v34.

**Lo que falta no es otro motor**, sino tres cosas:
1. **Un "cerebro" por empresa** que junte todo eso en un solo contexto. El Knowledge Graph y la memoria se construyen sobre las tablas actuales, no como base de datos aparte (ADR-013 y ADR-016).
2. **Los módulos que todavía no existen:** Analizar Marca, Auditoría y Posicionamiento contra competidores.
3. **El Asesor de Crecimiento**, que lee ese cerebro y dice qué hacer, con tareas que se llevan al calendario.

Hay cuatro puntos del pedido que **no se pueden cumplir tal cual** (§6):
- **"Confianza 94%"**: no hay datos que respalden ese número. El backtest de v53 no superó al azar y ADR-014 exige IA explicable.
- **Google Business**: MAHP no tiene esa integración; la API de Google pide su propia aprobación.
- **Competidores en Facebook** y **"monitorear conversaciones"**: Meta no da acceso a eso con los permisos que pedimos.
- **Share of Attention**: solo se puede **estimar** con los datos públicos de Instagram de los competidores que la empresa registre.

## 2. Qué existe hoy vs. lo que pide la visión

| Pedido | Ya existe | Dónde | Falta |
|---|---|---|---|
| **M1 Brand Analyzer** | Manual de marca **capturado a mano**: descripción, público, tono, palabras, evitar, paleta, tipografías, objetivos, idiomas | `brand_profiles` (v65), Contenido IA → Marca | Botón "✨ Analizar marca" que lo llene solo; campos nuevos: personalidad, valores, keywords y diferenciadores |
| **M2 Brand Audit** | Nada específico. La investigación v61 analiza **el giro**, no la marca | — | Todo: FODA, arquetipo, personas, pilares, Brand Score y plan |
| **M3 Market Positioning** | `business_discovery` de Instagram ya se usa para leer cuentas públicas como **fuente de tendencias** (hasta 20 por empresa, v56) | `tendencias` | Registro de competidores (directos, indirectos, aspiracionales), comparación de engagement, mapa de posicionamiento y huecos de mercado |
| **M4 Hashtag Opportunities** | **Sí**: score de oportunidad, competencia, engagement reciente, probabilidad de crecimiento y confianza | `hashtag_recommendations`, `hashtag_growth_predictions` (v59) | Nada; solo integrarlo al feed |
| **M4 Content Opportunities** | **Sí**: Predictivo (top 20 diario con score explicado), Próximas fechas por tema y Oportunidades IA (top 3 con propuestas) | v52–v54, v63–v68 | Unificar en un solo feed |
| **M4 Trend Detector** | **Parcial**: YouTube, hashtags de Instagram y cuentas fuente | `external_trends` (v49–v51) | Historial para medir crecimiento en el tiempo |
| **M4 Early Trend Detector** | No | — | Alerta 🚨 cuando una tendencia o un hashtag crece rápido, tiene poca competencia y encaja con la marca. Se calcula con código sobre el historial |
| **M5 Growth Advisor** | **Piezas sueltas**: el motor RSIS de 30 estrategias (v62) y las sugerencias de campañas (v60) | `campanias.js`, `estrategias.ts` | El asesor completo: preguntas y respuestas, planes semanal, mensual y trimestral, Growth Score y tareas |
| **Knowledge Graph** | Las relaciones ya existen como llaves foráneas: empresa ↔ giro ↔ fechas ↔ oportunidades ↔ propuestas ↔ actividades ↔ resultados | Esquema actual | Un **ensamblador de contexto** ("cerebro") que las lea juntas; conocimiento **por industria** entre empresas (§6, R5) |
| **Memoria de IA** | **Parcial**: conocimiento de la empresa (`knowledge_entries`), historial de prompts con búsqueda de texto completo y resultados (`content_generations` + `generation_outcomes`, v67–v68), respuestas aprendidas (v34) | v32–v34, v67–v68 | Resumen vivo de "qué le funciona a esta empresa" (temas, hashtags, formatos y horarios), recalculado con datos reales |
| **Predictive Engine** | **Sí** (Predictivo, calendario predictivo y medición a 48 h y 7 días) | v52–v54 | Mejores horarios y formatos **calculados con los datos propios** de `meta_content_insights`, con nivel de evidencia según el tamaño de la muestra |

## 3. Arquitectura propuesta

```
                         ┌───────────────────────────────────────────┐
  Fuentes                │  🧠 CEREBRO DE LA EMPRESA (company_brain)  │
  ───────                │  función que arma el contexto, con caché   │
  brand_profiles ───────►│  · Marca (M1)      · Auditoría (M2)        │
  brand_audits (nuevo) ─►│  · Competidores (M3) · Huecos de mercado   │
  competitors (nuevo) ──►│  · Oportunidades (M4: hashtags, fechas,    │
  meta_content_insights ►│    tendencias, oportunidades IA)           │
  hashtags · tendencias ►│  · Memoria: lo que funcionó (temas,        │
  predictivo · v67-68 ──►│    formatos, horarios y hashtags reales)   │
  campaign_research ────►│  · Campañas y calendario                   │
                         └──────────────┬────────────────────────────┘
                                        │ el mismo contexto para todos
               ┌────────────────────────┼─────────────────────────┐
               ▼                        ▼                         ▼
     🎯 Asesor de Crecimiento    Contenido IA / Campañas     Oportunidades IA
     (preguntas, planes, tareas,  (generan con más contexto)  (score con afinidad
      Growth Score)                                            de marca real)
```

**Reglas de diseño** (las mismas de los RFC anteriores):

- **Las cifras las calcula el código; la IA explica** (ADR-014). Growth Score, Brand Score y share de engagement salen de fórmulas visibles, y la IA redacta el porqué.
- **Lo que viene de la web lleva fuente.** Lo que no tiene fuente se marca "estimación", igual que en la investigación v61.
- **Nada se publica solo.** El asesor propone tareas y una persona las acepta, y así llegan al calendario (Human in the Loop, ADR-015).
- **Cada análisis caro tiene un límite** (por ejemplo, una auditoría cada 30 días, como la investigación) y se cobra al presupuesto de IA de la empresa (`ai_reserve` / `ai_settle`).
- **El conocimiento de una empresa no se mezcla con el de otra**, salvo en forma agregada y anónima, y solo con los términos de comunidad aceptados (v47).

## 4. Cómo quedaría cada módulo

**M1 ✨ Analizar marca**
- Lee el sitio web (búsqueda y lectura web de Claude), la bio y las últimas publicaciones de Instagram y Facebook (`meta_content_insights` y la Graph API ya conectada) y el historial de MAHP.
- Propone el manual completo. **La empresa revisa y acepta** campo por campo, sin sobrescribir lo que ya escribió a mano.
- Paleta: colores tomados del logo y de las fotos de la biblioteca de marca.
- Google Business: solo lo que aparezca en la búsqueda web, con fuente.

**M2 🧠 Auditoría completa**
- Informe por pasos, con el mismo patrón de cola que la investigación v61: propuesta de valor, diferenciadores, FODA, arquetipo, 3 buyer personas, pilares de contenido y plan de mejora a 90 días.
- **Brand Score** de 0 a 100, calculado con código a partir de criterios medibles: manual completo, consistencia de publicación, engagement contra la mediana del giro, respuesta a mensajes y coherencia visual. Cada criterio muestra su puntaje y lo que falta.

**M3 🚀 Posicionamiento**
- La empresa registra hasta 10 competidores (directos, indirectos y aspiracionales) con su cuenta de Instagram.
- Con `business_discovery`, el código calcula seguidores, frecuencia, engagement por publicación y **share de engagement** entre ellos.
- Claude compara mensajes y formatos y propone **nichos y segmentos desatendidos**, con fuente o marcados como estimación.
- Mapa visual de dos ejes, por ejemplo precio percibido contra especialización. **Es cualitativo y se marca así.**

**M4 🔥 Feed de oportunidades**
- Un solo feed que junta hashtags, fechas, tendencias y oportunidades IA, ordenado por prioridad.
- 🚨 **Tendencia emergente** cuando, con historial de al menos 2 semanas, algo crece más de un umbral, tiene competencia baja y encaja con la marca. La condición es visible en la tarjeta.

**M5 🎯 Asesor de crecimiento**
- Chat con preguntas sugeridas ("¿Qué publico esta semana?") que responde con el contexto del cerebro y cita de dónde sale cada recomendación.
- **Plan semanal** automático (lunes), y mensual y trimestral a pedido.
- **Tareas** con prioridad (alta, media o baja), impacto esperado y **nivel de evidencia** (en lugar de "confianza 94%", ver R1). Botón "Llevar al calendario".
- **Growth Score** de 0 a 100 en seis componentes: crecimiento, engagement, consistencia, posicionamiento, autoridad e innovación. Cada uno con su fórmula y datos reales; si un componente no tiene datos dice "sin datos", no se inventa.

## 5. Interfaz

Una pestaña nueva **"🧠 Inteligencia"** en el panel de la empresa, con las vistas Marca · Auditoría · Competencia · Oportunidades · Asesor. El Asesor abre por defecto con el plan de la semana y las tareas.

Las vistas que ya existen (hashtags, tendencias, predictivo, oportunidades) **no se mueven**. El feed solo las enlaza.

## 6. Riesgos y límites

| # | Riesgo | Mitigación |
|---|---|---|
| **R1** | **"Confianza 94%" sería un número inventado.** No hay datos de conversiones y el backtest de v53 no superó al azar | Prioridad explicada + **nivel de evidencia** (alta, media o baja según cuántos datos propios lo respaldan). Mostrar porcentaje solo cuando haya una medición real detrás (como en los hashtags v59) |
| **R2** | **Google Business:** no hay integración y la API de Google requiere una aprobación aparte | Por ahora, solo búsqueda web con fuente. Integración real como trámite futuro |
| **R3** | **Competidores:** Meta solo da datos públicos de cuentas de Instagram empresariales o de creador, vía `business_discovery`. Depende de la revisión de la app que está en curso (Instagram Public Content Access). Facebook de competidores no está disponible | M3 solo con Instagram; si Meta no aprueba, queda limitado a la búsqueda web |
| **R4** | **"Monitorear conversaciones"** (social listening): Meta no permite buscar menciones ni palabras clave en publicaciones ajenas. La búsqueda de hashtags tiene un tope de 30 hashtags distintos por semana por cuenta | Tendencias = hashtags dentro del tope, YouTube, cuentas fuente y búsqueda web. No se promete escucha social |
| **R5** | **Knowledge Graph entre empresas:** mezclar datos de clientes distintos | Solo agregados anónimos por giro (por ejemplo, "los Reels educativos rinden más en cafeterías") con un mínimo de empresas, y solo de las que aceptaron los términos de comunidad (v47). La redacción de esos términos no la hago yo |
| **R6** | **Costo de IA:** la auditoría, el posicionamiento y el asesor usan búsqueda web y contexto grande | Límites por empresa (auditoría y posicionamiento cada 30 días, asesor con tope diario), caché del cerebro y modelo económico por defecto (ADR-023) |
| **R7** | **Tamaño:** esto es más grande que RFC-004 | Fases cortas, cada una útil por sí sola, con publicación y prueba antes de la siguiente |

## 7. Fases propuestas

| Fase | Contenido | Por qué en este orden |
|---|---|---|
| **1** | **✨ Analizar marca** + campos nuevos del manual | Rápida, visible y alimenta todo lo demás |
| **2** | **🧠 Cerebro**: ensamblador de contexto + memoria "qué funciona" (horarios, formatos, temas y hashtags reales) | Base del asesor; Contenido IA y Campañas mejoran de inmediato |
| **3** | **🎯 Asesor v1**: plan semanal + tareas al calendario + preguntas | El diferenciador; ya tiene de qué alimentarse |
| **4** | **🧠 Auditoría** + Brand Score | Profundiza el contexto del asesor |
| **5** | **🚀 Posicionamiento** (competidores de Instagram) | Después del resultado de Meta (R3) |
| **6** | **🔥 Feed unificado** + 🚨 tendencia emergente | Necesita 2 semanas de historial |
| **7** | **Growth Score** + planes mensual y trimestral + mejores horarios y formatos | Con los datos de las fases anteriores |
| **8** | Conocimiento por industria entre empresas | Solo si se aprueba R5 |

Cada fase empieza con su migración (siguiente número libre), dominio puro con pruebas en `_shared/ai/`, Edge Function y UI, y se documenta en el CHANGELOG.

## 8. Decisiones que necesito del PO

1. **Confianza (R1):** ¿aceptas **prioridad + nivel de evidencia** en lugar de "Confianza 94%" mientras no haya mediciones que respalden un porcentaje?
2. **Orden:** ¿empezamos por la **Fase 1 (Analizar marca)**, como se recomienda, o prefieres ir directo al Asesor?
3. **Competidores (R3):** ¿M3 solo con Instagram, y después de que Meta apruebe?
4. **Entre empresas (R5):** ¿se permite el conocimiento agregado por giro (anónimo y con términos de comunidad), o cada empresa aprende solo de sí misma?
5. **Dónde vive:** ¿pestaña nueva "🧠 Inteligencia", o dentro de Contenido IA?
6. **Quién lo usa:** ¿administrador y director (recomendado), o también los colaboradores?

**Respuesta del PO (2026-12-13):**

| Decisión | Respuesta |
|---|---|
| 1 | Prioridad + nivel de evidencia; porcentaje solo con medición real |
| 2 | Empezar por la Fase 1 (Analizar marca) |
| 3 | *Valor provisional:* solo Instagram, después del resultado de Meta |
| 4 | Sí: conocimiento agregado y anónimo por giro, con términos de comunidad (fase 8) |
| 5–6 | Pestaña nueva "🧠 Inteligencia", solo para administrador y director |

**Coordinación (2026-12-13):** el **Módulo 4** (Hashtag Opportunities, Early Trend Detector y Opportunity Feed) lo está construyendo otra sesión: v72, fase 1 publicada, con las fases 2 a 4 pendientes (ver CHANGELOG 2026-12-13). La fase 6 de este RFC **no se construye aquí**: el Asesor (fase 3) leerá lo que ese módulo deje en `hashtag_recommendations` y `hashtag_emerging_alerts`.

---

## 9. Fase 1: ✨ Analizar marca (v73)

**Ubicación:** el botón vive en **Contenido IA → Marca**, donde ya está el manual (`brand_profiles`), para no duplicar la pantalla. La pestaña "🧠 Inteligencia" nace en la fase 3, con el Asesor, y montará esta misma vista.

**Flujo:**
1. "✨ Analizar marca" (solo administrador y director) → Edge Function **`inteligencia`**, acción `analizar_marca`. Crea una fila en `brand_analyses` (`generando`) y responde de inmediato.
2. En segundo plano junta lo que el negocio ya dice de sí mismo:
   - el manual actual;
   - la bio y la ficha de Instagram y Facebook (Graph API con el token de la página);
   - hasta 20 publicaciones recientes (las 12 con más interacciones y las 8 más nuevas);
   - la base de conocimiento;
   - hasta 3 imágenes de la biblioteca de marca (primero las que se llaman "logo").
3. Claude busca el sitio web y la ficha pública (máximo 5 búsquedas) y propone cada campo con **fuente** (sitio web, búsqueda web, Instagram, Facebook, publicaciones, conocimiento, logo o estimación), **por qué** y, si es web, **URL**.
4. `marcaAnalisis.ts` valida:
   - URLs que no salieron de la búsqueda real se quitan, y la fuente pasa a "estimación";
   - paleta solo si hubo imágenes de marca;
   - palabras de tono solo de la lista de 12;
   - límites iguales a los CHECK.
5. La pantalla muestra la propuesta campo por campo, con el valor actual al lado. Ya vienen marcados los campos vacíos; lo escrito a mano solo cambia si se marca. "Guardar lo seleccionado" usa el guardado de siempre (RLS v65).

**Campos nuevos del manual** (v73): sitio web, personalidad, valores, keywords y diferenciadores. `textoMarca()` los incluye, así que **toda la IA de Contenido IA, Oportunidades y Video animado los usa automáticamente**.

**Límites:** 3 análisis por empresa cada 24 h, y costo en el presupuesto de IA (`use_case 'inteligencia'`).

**Límites conocidos:** Google Business solo por búsqueda web (R2). Si Meta no responde para una red, el análisis sigue con lo demás.

---

## 10. Fases 2 a 8 (v77) — construidas juntas por pedido del PO

> PO 2026-12-13: "continúa con todas las fases; te doy todas las autorizaciones". La fase 6 (Feed y tendencias emergentes) es de la otra sesión (v72–v76) y aquí solo se **lee**.

**Pestaña "🧠 Inteligencia"** (`empresa.html`, administrador y director; `js/shared/inteligencia/`), con 5 vistas:

| Vista | Qué muestra |
|---|---|
| 🎯 **Asesor** | Growth Score con historial, plan semanal, mensual y trimestral con tareas, y preguntas al Asesor |
| 📊 **Qué funciona** | Memoria con datos reales: mejores formatos, días, horarios y hashtags propios; constancia semanal; publicaciones destacadas; tu giro en MAHP (fase 8) |
| ✨ **Marca** | La misma vista de Contenido IA → Marca, con "✨ Analizar marca" (fase 1) |
| 🧠 **Auditoría** | Brand Score + auditoría: resumen, propuesta de valor, diferenciadores, FODA, arquetipo, 3 buyer personas, pilares, plan de mejora y fuentes |
| 🚀 **Competencia** | Hasta 10 competidores de Instagram, comparativa real (seguidores, frecuencia, engagement, share de engagement y de atención, % Reels), mapa cualitativo, oportunidades, nichos, segmentos y análisis por competidor |

**Fase 2: Cerebro** (`_shared/ai/cerebro.ts` + `inteligencia/cerebro.ts`, tabla `company_brain`). Junta:
- marca;
- publicaciones de 120 días;
- seguidores;
- hashtags, emergentes y feed (otra sesión);
- oportunidades IA y predictivo;
- fechas nacionales, de la ciudad y por tema;
- campañas activas y calendario de 14 días;
- investigación de mercado;
- la última auditoría y el último posicionamiento;
- el agregado del giro.

Calcula con código, sin IA, la **memoria** (formatos, días, franjas y hashtags por mediana de interacciones, con nivel de evidencia por muestra) y las puntuaciones. Lo recalcula a pedido (caché de 3 h) y cada día con el cron `inteligencia-diario` (12:40 UTC) para las empresas con redes conectadas.

**Fase 3 y 7: Asesor.**
- Plan semanal, mensual o trimestral, en segundo plano. Claude recibe el cerebro con la evidencia de cada sección y devuelve tareas: título, detalle, tipo, canal, fecha, prioridad, impacto, por qué y "basado en".
- **El código limita la evidencia de cada tarea** a la mejor evidencia real de lo que cita (decisión 1 del PO: nunca "Confianza 94%").
- "📅 Llevar al calendario" crea la actividad. También existen "Ya lo hice", "Descartar" y "Recuperar".
- Preguntas con respuesta en Markdown y sus secciones de apoyo.
- Plan semanal automático los lunes (`inteligencia-semanal`, 13:30 UTC) para las empresas que usaron el Asesor en los últimos 45 días.
- Límites: 6 planes y 20 preguntas por empresa cada 24 h.

**Growth Score** (0–100, el promedio de los componentes con datos; con menos de 3 componentes se muestra "faltan datos"):

| Componente | Cómo se calcula |
|---|---|
| Crecimiento | % de seguidores en 30 días |
| Engagement | Últimas 4 semanas contra las 4 anteriores |
| Consistencia | Semanas con 2 o más publicaciones, de 8 |
| Posicionamiento | Share de engagement contra una parte igual |
| Autoridad | Seguidores contra la mediana de los competidores |
| Innovación | Variedad de formatos y % de Reels |

El historial diario se guarda en `growth_scores`.

**Fase 4: Auditoría + Brand Score.**
- Claude con búsqueda web (4 búsquedas; las URLs se verifican). Una vez por semana.
- El **Brand Score** lo calcula código con 5 componentes: manual completo, consistencia, atención a mensajes, engagement contra el giro e identidad visual (logo, paleta y tipografías).

**📸 Perfil de Instagram (2026-12-15).** Acción `perfil_instagram`, en vivo y sin IA. Pesos: nombre 15, biografía 15, qué ofreces 15, enlace 15, foto 10, ubicación 10, llamado a la acción 10 y actividad 10.
- "Qué ofreces" y "nombre" buscan palabras del giro: es una aproximación, no una lectura del sentido.
- Sin giro o sin ciudad, el componente queda sin valor y su peso se reparte entre los demás.
- Historias destacadas, publicaciones fijadas y botones de contacto no se califican.

**Fase 5: Posicionamiento.**
- `business_discovery` de Instagram para la cuenta propia y los competidores: seguidores y 30 publicaciones.
- `metricasCompetencia()` calcula seguidores, frecuencia, interacciones, tasa, share de engagement, share de atención y % de Reels.
- Claude explica con 3 búsquedas web. El mapa de dos ejes es **cualitativo** y así se indica.
- Una vez por semana. Depende de que Meta apruebe Instagram Public Content Access (R3).

**Fase 8: Conocimiento por giro.**
- `industry_benchmark(giro)` es una función SQL solo para la service role. Devuelve la mediana de interacciones por publicación y por formato de las empresas del giro que aceptaron los términos de comunidad vigentes (`sharing_companies()`, v47).
- **Solo con 5 empresas o más.** Nunca devuelve empresas, publicaciones ni textos.
- Alimenta "Tu giro en MAHP", el componente del Brand Score y el contexto del Asesor.

**Costos:** todo con IA se cobra al presupuesto de la empresa (`use_case 'inteligencia'`). El cerebro y las puntuaciones no usan IA.
