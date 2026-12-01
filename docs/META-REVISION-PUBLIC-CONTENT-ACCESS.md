# Solicitud a Meta: "Instagram Public Content Access"

> Necesaria para la función **Tendencias por hashtag de Instagram** (Inspiración, v50).
> Se pide en developers.facebook.com → app **Marketing Activity Hub Pro** (`1011783041707142`) → **Revisión de la app**.
> La app es del portafolio de Dunihub: quien haga la solicitud debe tener acceso de administrador a la app.

## 1. Qué se pide

| Elemento | Para qué |
|---|---|
| Función **Instagram Public Content Access** (acceso avanzado) | Usar `ig_hashtag_search` y `/{hashtag-id}/top_media` |
| Permiso **instagram_basic** (acceso avanzado) | Ya lo usa la app; debe estar aprobado junto con la función |

Lo que **no** se pide: ningún acceso a buscadores de Facebook ni a datos de usuarios. Solo se leen publicaciones públicas de un hashtag.

## 2. Texto para "Cómo usará tu app esta función" (en inglés, como lo pide Meta)

> Marketing Activity Hub Pro (MAHP) is a marketing management tool for small businesses in Mexico (restaurants, cafés, salons, retail). Each business connects its own Instagram professional account.
>
> We use Hashtag Search to show each business the public posts with the most engagement for hashtags related to its industry (for example #cafeteria or #restaurante), inside the "Inspiration" section of the business's dashboard. The business chooses up to 8 hashtags. For each top post we display the media, caption excerpt, like and comment counts, publication date and a link to the post on Instagram. Our AI explains the content pattern (format, hook, call to action) so the business can create its own original content. We never copy or republish the posts, never store or display usernames, and only keep the data for up to 45 days to compute daily trends. Queries are made with the business's own connected Instagram account and respect the 30 hashtags per 7 days limit.

## 3. Video de demostración (screencast, 1–2 min)

1. Inicia sesión en MAHP como admin de una empresa con Instagram conectado.
2. Abre la pestaña **Calendario → 💡 Inspiración → 🔥 Tendencias externas**.
3. Agrega una fuente **# Hashtag de Instagram** (por ejemplo `cafeteria`).
4. Muestra las publicaciones resultantes: miniatura, me gusta, comentarios y el enlace "Ver en Instagram".
5. Pulsa **🔎 Analizar por qué funciona** y muestra el análisis.
6. Muestra que se puede quitar el hashtag (✕).

Mientras no esté aprobada, la fuente aparece con "Pendiente de aprobación de Meta". Para grabar el video, Meta suele permitir probar con cuentas que tienen un rol en la app (administrador, desarrollador o tester).

## 4. Datos que pide el formulario

- **URL de la política de privacidad:** https://mahp-marketing.github.io/privacidad.html
- **Plataforma:** sitio web, https://mahp-marketing.github.io/
- **Instrucciones para el revisor:** usuario de prueba con su contraseña. Lo debe crear el PO; nunca se escribe en este repositorio.
