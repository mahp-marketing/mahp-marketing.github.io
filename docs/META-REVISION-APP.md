# Revisión de la app de Meta — MAHP como proveedor de tecnología

> App **Marketing Activity Hub Pro** (`1011783041707142`), portafolio Dunihub.
> Solicitud `1011783088373804`. Fecha de preparación: 2026-12-01.
> **Enviada a revisión el 2026-12-03** con 11 permisos. Estado en Meta: "Revisión en curso" (Meta indica que la mayoría se revisan en 20 días).
> Estado: la app ya es **proveedor de tecnología** (decisión del PO, irreversible). Quedan 13 permisos en la solicitud; los otros 7, que MAHP no usa, se quitaron.
> El texto para Meta va en **inglés**. Cada sección dice qué video grabar (1–2 min, con la pantalla de MAHP y la ventana de Meta cuando aplique).

## 0. Antes de enviar (bloqueantes)

- [x] **Aviso de privacidad actualizado (2026-12-02):** Anthropic en lugar de Groq, los 13 permisos, comunidad de inspiración, tendencias de Instagram y YouTube, retención de 45 días.
- [x] **Empresa de prueba "MAHP Demo"** (2026-12-02): página de Facebook "MAHP Demo" (Cafetería, id 1447196021812445) conectada; asistente en modo Asistido con 3 entradas ficticias (información general, horario, menú). Usuario administrador: la cuenta de prueba del PO; la contraseña nunca va en el repositorio.
- [x] **Instrucciones para revisores (2026-12-03):** pasos en inglés (inicio de sesión, Facebook Login for Business, mensajes, estadísticas, hashtags) y la cuenta de prueba, pegados solo en el formulario de Meta. La contraseña no va en el repositorio. "¿Facebook Login integrado?": Sí. Sin restricciones geográficas. Antes se agregó la plataforma "Sitio web" (https://mahp-marketing.github.io/), requisito de Meta para esta sección.
- [x] **Videos (2026-12-03), 12 de 12 subidos.** Grabados con capturas continuas del navegador (incluye la ventana emergente de Facebook) y convertidos a WebM con el ffmpeg de Playwright; Meta acepta WebM. Subtítulos en inglés.
  - Conexión con Facebook Login for Business (MAHP Demo): pages_show_list, business_management, pages_manage_metadata.
  - Messenger con la evaluadora Kimberly Hernandez Padilla → sugerencia de IA → envío → captura del Messenger del cliente: pages_messaging.
  - Con La Casa del Centro (empresa real, autorizada por el PO; solo cifras, sin mensajes ni contactos): read_insights, ads_read, pages_read_engagement, instagram_manage_insights e instagram_basic (mismo video), Instagram Public Content Access (#restaurante + análisis de IA).
  - DM de Instagram de la evaluadora a @mahp_148 → pestaña Instagram de Social Hub → sugerencia de IA → envío: instagram_manage_messages.
- [x] **instagram_manage_messages (2026-12-03):** video subido; la sección de permisos de la solicitud quedó completa. Los DM de @mahp_148 no llegaban al webhook hasta activar en la app móvil de Instagram "Permitir acceso a los mensajes" (Configuración → Mensajes y respuestas a historias → Herramientas conectadas). Ese interruptor no existe en la versión web. Cada cliente nuevo con Instagram necesitará activarlo.
- [x] **Textos de los 12 permisos pegados en el formulario (2026-12-02)**, guardados como borrador. ads_read usa la opción "datos de rendimiento de los anuncios para paneles personalizados". pages_messaging ya tiene los pasos para reproducirlo. public_profile solo pide la casilla.
- [x] **Casillas "Confirmo que… se usará de acuerdo con el uso permitido"** marcadas en los 12 permisos con autorización explícita del PO (2026-12-02).
- [x] **Marketing API Access Tier quitado de esta solicitud** (71 de 500 llamadas de prueba). Se pedirá después; ads_read funciona con acceso estándar.
- [x] **business_management quitado de esta solicitud (2026-12-03).** No está marcado en la configuración de Facebook Login for Business (1683981806659523) y el código no lo usa: páginas, Instagram y cuentas publicitarias se leen con granular_scopes de los otros permisos. Pedir un permiso que no se puede demostrar es motivo común de rechazo. Se vuelve a agregar desde "Personalizar" del caso de uso si algún día se necesita. **Quedan 11 permisos; las 5 secciones de la solicitud están completas. Falta solo que el PO dé clic en "Enviar para revisión".**
- [x] **pages_messaging:** página de prueba "MAHP Demo" elegida en el formulario; evaluadora con cuenta real: Kimberly Hernandez Padilla (rol Evaluador en Roles de la app).
- [x] **Tratamiento de datos:** encargados Supabase, Inc. y Anthropic, PBC (servicios de TI, Estados Unidos; Supabase está en us-west-2). Solicitudes de seguridad nacional en 12 meses: "No".
- [x] **Responsable de los datos:** Miguel Ángel Hernández Padilla, México (decisión del PO, 2026-12-02). Solicitudes de autoridades: política de minimización de datos (también en el aviso de privacidad, sección 7).
- [ ] URL de condiciones del servicio en Configuración básica: vacía. Es opcional; no se redacta texto legal sin el PO.

## 1. Texto de cada permiso ("Describe how your app uses this permission")

| Permiso | Texto (en inglés) | Video: qué mostrar |
|---|---|---|
| **Marketing API Access Tier** | MAHP reads (never edits) the ad accounts that each business explicitly selects when it connects with Facebook Login for Business. Once a day we read campaign insights (spend, messaging conversations started, cost per conversation) to show the business its campaign trends and AI suggestions in its private dashboard. | Sin video. Requiere llamadas de prueba ya hechas. |
| **Instagram Public Content Access** | We use Hashtag Search to show each business the public posts with the most engagement for hashtags related to its industry, inside the "Inspiration" section of its dashboard. The business chooses its hashtags. We display the media, caption excerpt, like and comment counts, date and a link to the post on Instagram, and our AI explains the content pattern so the business can create original content. We never republish posts, never show usernames, keep data for up to 45 days, and respect the 30-hashtags-per-7-days limit. | Calendario → Inspiración → Tendencias externas → agregar **#hashtag** → resultados → "Analizar por qué funciona". |
| **pages_show_list** | When a business connects with Facebook Login for Business, we list the Facebook Pages the user manages so they can choose the Page their business will use in MAHP. | Social Hub → Conexiones → "Conectar con Facebook" → ventana de Meta → elegir la página → "Conectada". |
| **pages_manage_metadata** | After the business connects its Page, we subscribe the Page to our app's webhooks (messages and postbacks) so new Messenger and Instagram messages arrive in the MAHP inbox. We also use it to verify the connection status. | Conectar la página → "Verificar conexión" → enviar un mensaje a la página desde otra cuenta → aparece en la bandeja de MAHP. |
| **pages_messaging** | MAHP is a unified inbox for small businesses. We receive the messages people send to the business's Page on Messenger and let the business's team reply from MAHP. Our AI drafts suggested replies from information the business published, and a member of the business team reviews each suggestion before sending it. All replies are sent inside the standard 24-hour messaging window; we do not send promotional messages outside it. | Enviar un mensaje a la página desde una cuenta personal → aparece en Social Hub → sugerencia de IA → responder desde MAHP → la respuesta llega en Messenger. **Instrucciones para reproducir:** entra con la cuenta de prueba, abre Social Hub, envía un mensaje a la página de prueba y contéstalo. |
| **business_management** | With Facebook Login for Business, the business selects which assets of its business portfolio (Page, Instagram account, ad account) MAHP may access. We read only those granted assets (granular scopes) to connect them to the business's MAHP workspace. | Ventana de Facebook Login for Business donde se eligen página, Instagram y cuenta publicitaria → aparecen conectados en MAHP. |
| **instagram_manage_messages** | We receive the Direct messages people send to the business's Instagram professional account and let the business's team read and reply from the MAHP unified inbox, with optional AI-suggested replies based on the business's own information that a team member reviews before sending, always inside the 24-hour window. | Enviar un DM a la cuenta de Instagram de prueba → aparece en la bandeja (pestaña Instagram) → responder desde MAHP → llega en Instagram. |
| **read_insights** | Once a day we read the business's own Page insights (views, reach, post engagements, follows) to show trends and period comparisons in its private "Social networks" dashboard. | Redes sociales → Estadísticas de Meta → filtros de 7, 30 o 90 días → gráficas de Facebook. |
| **ads_read** | We read insights of the ad accounts the business granted (spend, messaging conversations started, cost per conversation by campaign) to show campaign trends and AI suggestions in its private dashboard. We never create or edit ads. | Redes sociales → 📣 Tendencias de campañas → campañas con costo por conversación → 💡 Sugerencias de campaña. |
| **pages_read_engagement** | We read the business's own Page posts and their engagement to show its best-performing content and its content library, and we read the conversation participants' names so the team knows who wrote. | Redes sociales → Mejor contenido (publicaciones de Facebook) → Contenido maestro. |
| **public_profile** | Used to identify the person who connects their Facebook account to MAHP and show who connected each Page. | Sin video. |
| **instagram_manage_insights** | Once a day (and every 2 hours for stories) we read the business's own Instagram account and media insights (views, reach, interactions, story metrics) to show its content performance, story archive and best content in its private dashboard. | Redes sociales → Contenido de Instagram (publicaciones, reels, historias) → Contenido maestro. |
| **instagram_basic** | We read the business's own Instagram account profile and media list for its dashboard; we look up public reference accounts the business chooses (Business Discovery) to compare content; and it is required for Hashtag Search. | Contenido de Instagram de la cuenta → Tendencias externas → agregar @cuenta de referencia. |

## 2. Tratamiento de datos (respuestas basadas en cómo funciona MAHP hoy)

| Pregunta típica | Respuesta | ¿Confirmar? |
|---|---|---|
| Quién procesa los datos de la plataforma | **Supabase** (base de datos, archivos y funciones de servidor, en Estados Unidos) y **Anthropic** (IA: recibe el texto de los mensajes y de las publicaciones para sugerir respuestas y analizar contenido). GitHub Pages solo sirve la página, sin datos de Meta. | Confirmar la región de Supabase y las condiciones de uso de datos de Anthropic vigentes. |
| Dónde se guardan | Supabase (EE. UU.). Los tokens de Meta solo se guardan en el servidor y nunca llegan al navegador. | — |
| Aislamiento | Cada empresa solo ve sus datos (seguridad por filas en la base de datos), con pruebas automáticas de aislamiento. | — |
| Eliminación | La empresa desconecta su cuenta en Social Hub y los tokens se borran al momento; para borrar conversaciones, por correo (aviso de privacidad, sección 10). | Conviene una URL de "instrucciones de eliminación de datos" en la app de Meta. Ya existe en el aviso: `privacidad.html#eliminar-datos`. |
| Solicitudes de autoridades | El aviso de privacidad dice que se revelarán datos cuando una autoridad competente lo exija conforme a la ley. | Confirmar con un abogado si se necesita una política más detallada. |
| Responsable de protección de datos | Sin definir. | **El PO debe definirlo.** |

## 3. Instrucciones para revisores (borrador en inglés)

> 1. Go to https://mahp-marketing.github.io/login.html and sign in with the test account below.
> 2. Social Hub → Conexiones: the test Page and Instagram account are already connected (or tap "Conectar con Facebook" to see the Facebook Login for Business flow).
> 3. Send a message to the test Page / Instagram account from any account; it appears in Social Hub, where you can see the AI suggestion and reply.
> 4. Redes sociales: Page/Instagram insights, campaign trends and content tables.
> 5. Calendario → 💡 Inspiración → Tendencias externas: add a hashtag (e.g. "restaurante") to see Hashtag Search results.
>
> Test account: [EMAIL DE PRUEBA] / [CONTRASEÑA — la escribe el PO]

## 4. Riesgos

- Las respuestas vagas o que no coinciden con la política de privacidad pueden hacer perder el acceso a la plataforma (aviso de Meta en el formulario).
- Ser proveedor de tecnología trae revisiones periódicas y la renovación anual de "uso de datos".
