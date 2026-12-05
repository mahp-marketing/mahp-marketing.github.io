# RFC-002 — 🔮 Contenido Predictivo (tercera pestaña de Inspiración)

> Estado: **aprobado por el PO (P1–P8, 2026-12-05); fases 0+1 construidas** (migración v52, Edge Function `predictivo`, pestaña en `js/shared/predictivo.js`). Fases 2–3 (aprendizaje de pesos, medición de resultados) pendientes. Fecha: 2026-12-05.
> Construye sobre `RFC-001-PREDICTIVE-CALENDAR.md` (mismo motor, misma
> definición de las cifras). RFC-001 responde "¿qué publico esta semana y
> cuándo?"; este RFC responde "¿qué tiene más probabilidad de funcionar
> mañana y qué está empezando a crecer?". Se diseñan juntos para no tener
> dos modelos que digan cosas distintas.

---

## 0. Resumen

La pestaña tendrá cinco bloques, todos generados por un trabajo diario:

1. **⭐ Publica esto mañana**: la idea #1, completa (idea, gancho, guion, texto en pantalla, copy, CTA, hashtags, objetivo) con su **MAHP Predictive Score** y el porqué.
2. **🏆 Top 20 ideas**: título, formato, red, dificultad, score, nivel de confianza y cinco probabilidades.
3. **🚀 Tendencias emergentes**: temas, formatos y estilos que **empiezan** a crecer (aceleración), no los más populares.
4. **⏰ Alertas tempranas**: eventos y temporadas de los próximos 7–21 días que conviene preparar desde hoy.
5. **📈 Evolución**: score de las ideas, precisión de las predicciones contra lo publicado y estado "aprendiendo".

Tres reglas de diseño, iguales que en RFC-001:

- **La IA propone y redacta; las cifras las calcula el código.** Claude nunca inventa un score ni un porcentaje (ADR-014). Un validador rechaza cifras que no vengan de los datos.
- **Modelo estadístico explicable, no una red entrenada.** Hoy hay ~170 publicaciones medidas entre 3 empresas, unas 25 Reels por empresa en 90 días. Alcanza para estimar efectos con encogimiento (empirical Bayes) y aprender con cada publicación; no para entrenar *machine learning* sin sobreajustar. El modelo puede cambiar a uno entrenado cuando haya ≥ 1,000 piezas evaluadas (§7.4).
- **Las probabilidades son relativas al propio negocio**: "78 % de probabilidad de superar tu promedio de comentarios". Así se pueden verificar después. Un "78 % de engagement" absoluto no es medible con los datos de Meta.

## 1. Datos disponibles hoy (verificado 2026-12-05, consulta de solo lectura)

| Fuente pedida | Estado real | Uso |
|---|---|---|
| Publicaciones históricas propias | ✅ `meta_content_insights`: empresa 1 = 45 Reels, 4 carruseles, 3 imágenes, 6 historias, 19 FB; empresa 2 = 42 Reels, 9 carruseles, 9 historias, 34 FB | Componente **Empresa** |
| Publicaciones de todas las empresas MAHP | ✅ `inspiration_items` (362), solo de empresas que aceptaron los términos de comunidad (v47) | Componente **Industria** |
| Rendimiento por industria | 🟡 Solo 1 de 3 empresas tiene giro (`restaurante`). Con < 5 empresas por giro se usa toda la red MAHP como referencia y se avisa | **Industria** (débil al inicio) |
| Historias, Reels, videos, carruseles, posts | ✅ Todas las medidas por formato | Formato recomendado |
| Instagram (tendencias) | 🟡 Hashtags (v50) y cuentas de referencia: 128 tendencias, ya traducidas (v51). Hashtags pendientes de la revisión de Meta *Public Content Access* | **Tendencias externas** |
| YouTube Shorts | 🟡 Implementado (v49); requiere la clave `YOUTUBE_API_KEY` que crea el usuario | **Tendencias externas** |
| TikTok | ❌ Sin API comercial de tendencias. Scraping prohibido por sus términos | **Fuera de alcance** |
| Facebook (tendencias) | ❌ Meta no ofrece búsqueda ni tendencias públicas de Facebook a apps | **Fuera de alcance** |
| Audios en tendencia | ❌ Ni Instagram ni YouTube exponen audios por API | **Fuera de alcance**; la IA puede sugerir "usa un audio en tendencia de la app" sin nombrar uno |
| Google Trends | 🟡 API oficial en alfa cerrada; hay que solicitar acceso | Fase 3 si Google lo concede |
| Eventos regionales, festividades, puentes, quincenas, vacaciones, regreso a clases | ❌ No existe. **Las empresas no tienen ciudad ni estado** | Fase 0: calendario MX curado + eventos por ciudad con búsqueda web y fuente |
| Clima | ❌ Las API gratuitas no permiten uso comercial | Fase 3 (plan pagado) |
| Conversiones | ❌ MAHP no recibe ventas | **Proxy rotulado**: conversaciones con intención de reserva o precio (E1–E6) después de publicar |
| Mensajes directos | ✅ `messages` + `conversations` | Proxy de P(mensajes) |
| Vínculo idea → publicación | ❌ Carencia crítica: sin él no hay aprendizaje | Fase 0 (§7.1) |

## 2. Definiciones (contrato de las cifras)

| Término | Definición |
|---|---|
| **Índice real** | Índice de Contenido maestro (v40) de la pieza a 7 días: percentil ponderado contra el mismo negocio, red y formato en 90 días. |
| **MAHP Predictive Score** | Estimación del índice real que tendrá la idea (0–100). Escala del PO: 🟢 Muy alto 80–100 · 🟡 Alto 60–79 · 🟠 Medio 40–59 · 🔴 Bajo 0–39. |
| **Confianza** | Independiente del score: cuánta evidencia lo sostiene (`n_eff` y ancho del intervalo, RFC-001 §5.3). Una idea puede tener score 85 y confianza baja. |
| **P(engagement / compartidos / comentarios / mensajes / conversión)** | Probabilidad de superar la mediana del negocio en esa métrica. "Mensajes" y "conversión" son proxies (§1) y se rotulan así. |
| **Precisión** | `100 − |score − índice real|` por pieza; el dashboard muestra el promedio con su `n`. |
| **Aceleración** | Cambio de la tasa de crecimiento de una tendencia entre dos lecturas (interacciones/día hoy vs. hace 3–7 días). |

## 3. Arquitectura

```mermaid
flowchart LR
  subgraph Fuentes
    A[meta_content_insights<br/>propio] --> F
    B[inspiration_items<br/>red MAHP] --> F
    C[external_trends + snapshots<br/>IG / YouTube] --> F
    D[calendar_events<br/>MX + ciudad] --> F
  end
  F[content_features<br/>etiquetado Haiku] --> M[Modelo<br/>6 componentes]
  M --> G[Generador diario<br/>Claude: 40 candidatos]
  G --> S[Scoring por código<br/>Top 20 + confianza + P]
  S --> U[UI 🔮 Contenido Predictivo]
  U -->|"Lo publico"| ACT[actividades]
  ACT --> E[Emparejar con publicación real]
  E --> L[Aprendizaje nocturno<br/>pesos, sesgo, calibración]
  L --> M
```

Componentes nuevos:

- Edge Function **`predictivo`** (modos `diario`, `features`, `contexto`, `evaluar`, y con sesión `ver`, `publicar`, `regenerar`, `descartar`).
- Reutiliza `_shared/ai/*` (proveedor, ledger y presupuestos de IA de la empresa), `cron_secret_ok()`, el índice de v40 y las tendencias de v49–v51.
- UI en `js/shared/predictivo.js`, como tercera pestaña de `inspiracion.js`.

## 4. Motor predictivo

### 4.1 Los 6 componentes del score (pesos iniciales del PO)

Cada componente produce un sub-score 0–100 por código:

| Componente | Peso inicial | Cómo se calcula |
|---|---|---|
| Industria | 30 % | Percentil medio de piezas de la red MAHP con las mismas features (formato, gancho, CTA, tema), del mismo giro si hay ≥ 5 empresas; si no, de toda la red, con encogimiento hacia 50 |
| Empresa | 20 % | Efectos empirical Bayes de las features en las piezas propias (RFC-001 §5.2) |
| Tendencias externas | 20 % | Afinidad de la idea con tendencias vigentes de sus fuentes (tema/formato coincidente, ponderado por puntaje y frescura) |
| Temporalidad | 15 % | Rendimiento histórico por día y franja + cercanía de un evento o temporada relevante + quincena |
| Geográfico | 10 % | Evento o tema de la ciudad del negocio en los próximos días (requiere ciudad) |
| Aceleración | 5 % | Aceleración de la tendencia con la que coincide (§2) |

```
score = Σ wᵢ · subscoreᵢ   (sobre los componentes con datos)
```

- **Componente sin datos** (p. ej. sin ciudad o sin tendencias): no cuenta como 0; su peso se reparte entre los demás y la confianza baja un nivel. La UI dice qué falta ("Agrega tu ciudad para activar el componente geográfico").
- **Señales externas sin historial propio** (evento o tendencia que el negocio nunca ha probado) se limitan a +8 puntos sobre lo que daría el resto, como en RFC-001: son hipótesis.
- Las cinco probabilidades salen de Beta-Binomial por métrica (RFC-001 §5.2.5), no del score.

### 4.2 Generación diaria (por empresa, 11:30 UTC = 5:30 a.m. Aguascalientes)

1. Contexto compacto: giro, ciudad, pilares, conocimiento del negocio (E4: productos, precios, promociones reales), eventos de los próximos 21 días, top tendencias y emergentes, qué funciona y qué no en la empresa (efectos con su `n`).
2. **Claude genera 40 candidatos** con esquema JSON cerrado: título, formato, red, tema, gancho, CTA, features, dificultad, evento o tendencia en la que se apoya.
3. **El código califica** cada candidato (§4.1), elimina duplicados y casi duplicados de los últimos 14 días, y elige el Top 20 con diversidad: no más de 8 del mismo formato ni 5 del mismo tema; 2 de cada 20 son de exploración (formatos con poca evidencia, marcados 🔴 "para aprender").
4. **Claude detalla la #1** ("Publica esto mañana"): gancho, guion, texto en pantalla, copy, CTA, hashtags, objetivo. El porqué se arma con las cifras de los componentes; el validador rechaza cifras que no estén en los datos.
5. Las demás ideas se detallan **bajo demanda** al abrirlas (ahorra costo).

### 4.3 Tendencias emergentes

Requiere guardar la **historia** de cada tendencia (hoy solo se guarda la última lectura): tabla `trend_snapshots`.

- Por tendencia: aceleración = (interacciones/día ahora − hace 3–7 días) / hace 3–7 días.
- Por tema y formato: la IA etiqueta cada tendencia y cada pieza de la red MAHP con tema y estilo (taxonomía cerrada). Se compara la participación de cada tema en los últimos 7 días contra los 28 anteriores.
- "Aún no saturado": crece la aceleración pero todavía hay pocas piezas (participación < percentil 50).
- Se muestra con la evidencia ("aparece en 12 publicaciones de la semana, el doble que el mes pasado") y su fuente.

### 4.4 Inteligencia local

- **Calendario MX curado** (semilla que mantiene el `super_admin`): festivos y puentes, Día de las Madres, Buen Fin, Navidad, regreso a clases SEP, vacaciones, quincenas (15 y último día).
- **Eventos por ciudad** (semanal): Claude con búsqueda web encuentra eventos de los próximos 45 días (ej. Aguascalientes: Feria Nacional de San Marcos, conciertos, partidos, eventos del centro). Cada evento entra con `source_url`; sin fuente no se guarda; si la fecha no está confirmada se muestra "por confirmar". El admin puede ocultar eventos. El costo se comparte entre las empresas de la misma ciudad.
- **Temporalidad gastronómica y turística**: la IA la propone como evento curado con fuente (ej. temporada de chiles en nogada), no la inventa.

## 5. Modelo de datos (migración v52, propuesta)

| Tabla / cambio | Para qué | RLS |
|---|---|---|
| `companies.city`, `companies.state` | Componente geográfico y eventos locales | Admin edita; miembros leen |
| `calendar_events` (`scope` nacional/ciudad, `city`, `starts_on`, `ends_on`, `title`, `kind`, `source_url`, `status` propuesto/confirmado) | Eventos y temporadas | Lectura por ciudad de la empresa; escribe la función |
| `company_event_hidden` | Eventos que el admin oculta | Empresa |
| `content_features` (pieza → formato, tema, gancho, CTA, pilar, promo, precio, personas, evento) | Features de piezas propias y de la red | Empresa (propias); la red, solo vía RPC agregada |
| `trend_snapshots` (tendencia, fecha, métricas) | Aceleración | Empresa |
| `predictive_runs` (empresa, fecha, estado, costo, versión del modelo) | Una corrida diaria | Empresa |
| `predictive_ideas` (corrida, rango, título, formato, red, features, subscores, score, confianza, P×5, detalle JSON, estado: nueva/descartada/publicar/publicada) | Top 20 y "Publica esto mañana" | Empresa; escribe la función |
| `predictive_outcomes` (idea, media_id, método de emparejamiento, índice a 48 h y 7 d, precisión) | Aprendizaje | Empresa |
| `predictive_model_params` (empresa, versión, pesos, k, sesgo, calibración, métricas de validación) | Versionado del modelo | Empresa (lectura) |

Ninguna tabla de la red MAHP expone empresa, caption ni media_id de otra empresa (igual que v47): el componente Industria lee agregados por RPC `security definer` filtrada por `sharing_companies()`.

## 6. Interfaz

Pestañas de Inspiración: **💡 Lo mejor de MAHP · 🔥 Tendencias externas · 🔮 Contenido Predictivo**.

```
┌──────────────────────────────────────────────────────────────┐
│ ⭐ PUBLICA ESTO MAÑANA                     Score 86 🟢  Conf. 🟡 │
│ Reel · Instagram · Dificultad baja                           │
│ "3 cenas navideñas para grupo por menos de $X"               │
│ Gancho · Guion · Texto en pantalla · Copy · CTA · #hashtags   │
│ ¿Por qué 86? Industria 81 · Tu historial 88 · Tendencias 79 │
│  · Temporada 95 (posadas, 12 días) · Local — (sin ciudad)    │
│ [📅 Lo publico]  [🔁 Otra idea]  [📋 Copiar]                   │
├───────────────────────────────┬──────────────────────────────┤
│ 🏆 TOP 20 (filtros: red,       │ 🚀 EMERGENTES                 │
│ formato, dificultad)           │  ▲ "cena navideña en grupo"   │
│ 1 ▸ 86 🟢 Reel IG ...           │    +120 % en 7 días · 🟠       │
│ 2 ▸ 82 🟢 Carrusel ...          │ ⏰ ALERTAS                     │
│ P: eng 74% · comp 61% ·        │  Posadas en 12 días: prepara │
│    com 68% · msj* 40% · conv* │  hoy el reel de reservas      │
├───────────────────────────────┴──────────────────────────────┤
│ 📈 Evolución: score medio del Top 5 · Precisión 78 (n=9) ·    │
│ "Aprendiendo: faltan 11 publicaciones para calibrar"          │
└──────────────────────────────────────────────────────────────┘
* proxy
```

- **"📅 Lo publico"** crea la actividad en el calendario con responsable y fecha, y deja la idea ligada para medirla.
- Todos los miembros ven la pestaña; **generar de nuevo, publicar y descartar**: administrador y director (como en RFC-001 D2).
- Inspiración visual (TikTok Creative Center, Meta Business Suite): tarjetas con miniatura de referencia, barras de componentes del score y sparklines de aceleración; colores de la escala del PO. Mismo sistema visual de la app (`assets/styles.css`).

## 7. Aprendizaje continuo

### 7.1 Emparejar idea → publicación (prerrequisito)

MAHP no publica en Meta todavía. Después de cada `meta-insights` diario, el modo `evaluar`:

- Busca una publicación nueva de la misma red y formato a ±2 días de una idea marcada "Lo publico".
- Compara textos (trigram; si hay duda, Haiku). ≥ 0.8 se empareja solo; si no, se pide confirmar con un clic.

### 7.2 Cada noche

1. Etiqueta las piezas nuevas (propias y de la red).
2. Mide las ideas publicadas a 48 h y 7 días: índice real, precisión, aciertos de P.
3. Recalcula efectos con **todas** las piezas maduras, no solo las sugeridas.
4. **Re-pondera los 6 componentes** con validación *leave-one-out*: pesos no negativos que suman 1, encogidos hacia los pesos del PO (30/20/20/15/10/5) según `n/(n+30)`. Con menos de 30 ideas evaluadas se quedan los pesos del PO.
5. Calibración isotónica de las P con ≥ 50 resultados.
6. Versiona el modelo; si la precisión en validación empeora más de 3 puntos, se conserva la versión anterior.

### 7.3 Métricas visibles

Precisión media con `n`, acierto direccional (de las ideas con P ≥ 70 %, cuántas superaron la mediana), tabla de calibración y evolución por semana.

### 7.4 Cuándo pasar a machine learning

Con ≥ 1,000 piezas evaluadas entre empresas del mismo giro, se evalúa un modelo de gradient boosting fuera de línea contra este. Solo reemplaza al actual si mejora la precisión en una muestra apartada.

## 8. Trabajos programados (UTC)

| Hora | Trabajo | Estado |
|---|---|---|
| 09:15 | `meta-insights` | existente |
| 10:00 | `predictivo` → `features` (etiquetar nuevas) | nuevo |
| 10:30 | `tendencias-diarias` + **snapshot** | existente + cambio |
| 11:00 | `inspiracion-diaria` | existente |
| 11:15 | `predictivo` → `evaluar` (emparejar, medir, re-ponderar) | nuevo |
| 11:30 | `predictivo` → `diario` (Top 20 + Publica esto mañana) | nuevo |
| sábado 12:00 | `predictivo` → `contexto` (eventos por ciudad) | nuevo |

## 9. Caché, costo y escalabilidad

- **Caché**: la corrida diaria se guarda en `predictive_ideas`; la UI solo lee (RPC con RLS), sin llamar a la IA al abrir. El detalle de una idea se genera una vez y se guarda. Los eventos por ciudad se comparten entre empresas de esa ciudad.
- **Costo estimado por empresa** (modelo por defecto de la empresa; con Haiku 5.5 a $0.10/$0.50 por millón): candidatos ≈ 6k in / 8k out ≈ $0.005; detalle de la #1 ≈ $0.002; etiquetado ≈ $0.0005 por pieza; eventos ≈ $0.05 por ciudad a la semana. **≈ US$0.25 al mes por empresa**. Todo pasa por el ledger y el presupuesto diario de IA de la empresa; si se agota, se muestra la corrida anterior.
- **Escalabilidad**: el trabajo diario procesa empresas en lotes (cola en `predictive_runs`, un worker con reintentos) para no exceder el límite de 150 s por invocación; índices por `(company_id, run_date)`; los agregados de la red se precalculan una vez por noche, no por empresa.
- **Observabilidad**: cada corrida guarda duración, costo, componentes sin datos y errores; tarjeta en `admin.html` con corridas fallidas y precisión por empresa; logs `[predictivo]` en la función.

## 10. Pruebas

- Unitarias Deno (sin red): sub-scores, reparto de pesos sin datos, tope de señales externas, Beta-Binomial, diversidad del Top 20, aceleración, validador de cifras del porqué, re-ponderación con encogimiento.
- Aislamiento (SQL como `authenticated`): una empresa no lee ideas, eventos ocultos ni features de otra; la red solo agrega empresas con términos aceptados (patrón de `inspiracion_privacidad.sql`).
- Rendimiento: RPC de lectura < 1 s con el timeout de ~8 s de `authenticated`.

## 11. Roadmap

| Fase | Contenido | Entregable verificable |
|---|---|---|
| **0 · Cimientos** | Ciudad/estado y giro de cada empresa; calendario MX; eventos por ciudad con fuente; `content_features` + etiquetado retroactivo (~170 piezas propias + 362 de la red); `trend_snapshots` | Cada pieza tiene features; cada empresa ve sus próximos eventos con fuente |
| **1 · MVP de la pestaña** | Corrida diaria; Top 20; Publica esto mañana; emergentes; alertas; score de 6 componentes con pesos del PO; confianza; "Lo publico" → actividad | La pestaña muestra ideas nuevas cada mañana con su porqué |
| **2 · Aprendizaje** | Emparejamiento, precisión a 48 h/7 d, re-ponderación nocturna, calibración, evolución en el dashboard | Primera cifra de precisión con `n ≥ 10` (≈ 3–4 semanas de uso) |
| **3 · Fuentes avanzadas** | Google Trends (si dan acceso); hashtags de IG (tras la revisión de Meta); YouTube con clave; clima; imagen de referencia (visión) | — |

RFC-001 (calendario semanal) reutiliza el mismo modelo y se construye después de la fase 2, como una vista "planear la semana" sobre estas ideas.

## 12. Decisiones del PO antes de construir

| # | Decisión | Recomendación |
|---|---|---|
| P1 | Probabilidades relativas: "X % de probabilidad de superar tu promedio de …" | Sí (única forma medible) |
| P2 | Pedir ciudad y estado a cada empresa (admin) | Sí; sin ellos el componente geográfico queda apagado |
| P3 | Eventos por ciudad con búsqueda web de Claude, siempre con fuente | Sí |
| P4 | "Mensajes" y "conversión" como proxies rotulados | Sí, hasta tener una fuente de ventas |
| P5 | TikTok, Facebook y audios en tendencia fuera de alcance (sin API oficial) | Sí; Google Trends se solicita |
| P6 | Pesos 30/20/20/15/10/5 como punto de partida que el aprendizaje ajusta (con encogimiento) | Sí |
| P7 | Quién genera de nuevo / publica / descarta: admin y director; todos ven | Sí |
| P8 | Empezar por fases 0 y 1 juntas; fase 2 en cuanto haya ideas publicadas | Sí |

Estas decisiones sustituyen a D1–D9 de RFC-001 donde se traslapan (D1=P1, D3=P2, D4=P3, D7=P4, D5=P5, D2=P7, D9=P8).

## 13. Qué no promete

- Predecir "lo que funcionará mañana" con certeza: es una probabilidad con su confianza, y al inicio la mayoría de las ideas nacerán 🟠 o 🔴 en confianza.
- Tendencias de TikTok, Facebook o audios: no hay acceso oficial.
- Conversiones reales: MAHP no recibe ventas.
- Precisión demostrada antes de 3–4 semanas de ideas publicadas y emparejadas; la interfaz lo dice ("aprendiendo").
