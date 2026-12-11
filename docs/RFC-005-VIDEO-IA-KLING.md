# RFC-005 — Videos con IA (Kling) en Contenido IA

> **Fase 0: análisis y propuesta.** No incluye código.
> Fecha: 2026-12-10. Estado: **Fase 0 cerrada (decisiones del PO en §9) · Fase 1 por iniciar**.
> Pedido del PO: conectar un editor de imágenes y videos con IA a MAHP. Se eligió **Kling** por costo-beneficio frente a Runway.

---

## 1. Conclusión principal

Kling sí se puede conectar a MAHP. El patrón es el mismo de siempre: una Edge Function con la llave en Supabase Secrets (ADR-007) y un trabajo asíncrono que avisa al terminar.

**Hallazgo importante: ya existe trabajo empezado.** Otra sesión dejó `supabase_schema_v69.sql` sin commit (2026-12-10 00:57) con el título *"Contenido IA genera imágenes y videos reales (fal.ai)"*. Contiene:

- `media_generations`: cada imagen o video pedido, con estados `en_cola → procesando → lista | error`, ligado a `opportunity_proposals` y a `content_assets`;
- `media_quotas` y `media_usage`: cuota **mensual** por empresa, por defecto 60 imágenes y 10 videos;
- `consumir_cuota_media()` y `devolver_cuota_media()`: reserva atómica y devolución si la generación falla;
- Realtime para que la galería se actualice sola;
- `content_assets.purpose = 'marca'`.

También existe `test-results/mcp/aplicar_v69.js` (01:13), un script para aplicarlo en el editor SQL de Supabase. **No sé si llegó a aplicarse.** Las funciones que menciona (`generate-image`, `generate-video`, `media-webhook`) **no están en el repo**.

**fal.ai ya ofrece los modelos de Kling** (`fal-ai/kling-video/...`): imagen a video, texto a video, versiones 2.1, 2.6, 3.0 y 4.0, con cola y webhook.

Por eso la recomendación es **no crear un sistema paralelo** (ADR-013):
- terminar v69 y usar **Kling a través de fal.ai** como primer modelo de video;
- dejar una capa de proveedor intercambiable para poder pasar a la API directa de Kling después, si conviene por precio.

## 2. Qué haría Kling dentro de MAHP

| Caso de uso | Entrada | Salida | Prioridad |
|---|---|---|---|
| **Animar foto de producto** (imagen a video) | Una foto de la biblioteca (`content_assets`) + instrucción de movimiento | Clip de 5 o 10 s, vertical (Reel/Story) o cuadrado (feed) | **Alta**: es lo que más rinde por peso |
| **Reel desde una propuesta** | Propuesta Reel/Story de Oportunidades IA (v68) + foto de partida | Clip ligado a la propuesta y a la oportunidad | Alta |
| **Video desde texto** | Solo texto (Claude redacta el prompt con la marca) | Clip genérico | Media: menos control de marca |
| Editar un video existente (cambiar fondo o estilo) | Video del usuario | Video editado | **Fuera de alcance**: eso es Runway Aleph |

Lo que **no** hace: publicar en Meta. Sigue vigente R1 de RFC-004: "publicar" = llevar al calendario y aprobar.

## 3. Costos

Precios por segundo de video generado, en dólares. Fuentes: páginas de modelo de fal.ai y reseñas de terceros, consultadas el 2026-12-10. **Hay que confirmarlos en el panel antes de fijar cuotas.**

| Modelo (vía fal.ai) | Precio | Clip de 5 s |
|---|---|---|
| Kling 2.6 Pro, sin audio | $0.07/s | **$0.35** |
| Kling 2.6 Pro, con audio | $0.14/s | $0.70 |
| Kling 2.1 Pro | $0.49 los primeros 5 s | $0.49 |
| Kling 4.0, 720p | $0.157/s | $0.79 |
| Kling 4.0, 1080p | $0.235/s | $1.18 |
| Kling O3 4K | $0.42/s | $2.10 |
| *Runway Aleph, para comparar* | *~$0.28/s* | *~$1.40* |

**Ejemplo de costo mensual con la cuota de v69 (10 videos por empresa):**

| Escenario | Por empresa al mes | 20 empresas |
|---|---|---|
| Kling 2.6 Pro, 5 s, sin audio | $3.50 | $70 |
| Kling 2.6 Pro, 10 s, sin audio | $7.00 | $140 |
| Kling 4.0 1080p, 5 s | $11.80 | $236 |

Además, Claude redacta el prompt de movimiento: menos de $0.001 por video con Haiku 5.5 (ADR-023), un costo despreciable.

**fal.ai vs. API directa de Kling:**
- **fal.ai**: una sola llave (`FAL_KEY`, ya prevista en v69), pago por uso sin paquetes, cola con webhook y acceso a otros modelos de imagen en la misma cuenta.
- **Kling directo**: puede salir más barato con paquetes prepagados (1 unidad ≈ $0.14). Pero pide llave de acceso y secreto (firma JWT), compra de paquetes y una segunda integración.
- Con el volumen actual, **fal.ai es más simple y el sobrecosto es menor que el trabajo de mantener dos integraciones**.

## 4. Arquitectura propuesta

```
Navegador (Contenido IA)                    Supabase                                   fal.ai (Kling)
────────────────────────                    ────────                                   ──────────────
[🎬 Animar foto] ──functions.invoke──► generate-video
                                        1. valida sesión y rol
                                        2. consumir_cuota_media(empresa,'video')  ✗ → "Sin cuota este mes"
                                        3. Claude redacta prompt (marca + propuesta)
                                        4. URL firmada (10 min) de la foto ───────► submit(queue, webhookUrl)
                                        5. media_generations: en_cola + request_id ◄── request_id
                                                                                       … 1–5 min …
                                    media-webhook ◄──────────────────────────────────── POST resultado
                                        6. verifica firma del webhook
                                        7. descarga el MP4 (la URL del proveedor caduca)
                                        8. lo guarda en el bucket contenido-ia → content_assets
                                        9. media_generations: lista (o error + devolver_cuota_media)
Galería ◄──── Realtime (media_generations) ─┘
                                    pg_cron cada 5 min: consulta el estado de los trabajos
                                    "procesando" con más de 15 min (por si el webhook se perdió)
```

**Piezas:**

| Pieza | Archivo | Nota |
|---|---|---|
| Dominio puro (tipos, validación, tabla de costos, armado del pedido) | `supabase/functions/_shared/media/` (`proveedor.ts`, `kling.ts`, `*_test.ts`) | Interfaz `VideoProvider` con `enviar()`, `consultar()` y `verificarWebhook()`. Cambiar a Kling directo = otro adaptador |
| Pedir video | `supabase/functions/generate-video/index.ts` | Nunca espera el video: responde en menos de 5 s (límite de 150 s de las Edge Functions) |
| Recibir resultado | `supabase/functions/media-webhook/index.ts` | Desplegar con `--no-verify-jwt`, como `meta-webhook`. La seguridad viene de la **firma de fal.ai**, no del JWT |
| Barrido de pendientes | `pg_cron` + `pg_net` (ADR-008) | Si el webhook no llega, el barrido consulta el estado del trabajo en fal.ai |
| UI | `js/shared/contenidoIA/video.js` + botón en `biblioteca.js` y en las propuestas de `oportunidades.js` | Indicador de cuota (`get_cuota_media`), galería con estados y vista previa |
| Datos | v69 (ya escrito) + una migración pequeña nueva si hace falta: `media_generations.costo_usd` y `segundos` para el tablero de consumo | El siguiente número libre al momento de construir |

## 5. Encaje con lo que ya existe

| Ya existe | Cómo se usa |
|---|---|
| Biblioteca `content_assets` + bucket `contenido-ia` (50 MB, v65) | Foto de partida y destino del video. Un clip de 10 s en 1080p pesa entre 5 y 20 MB, dentro del límite |
| Manual de marca `brand_profiles` (v65) | Claude lo usa para escribir un prompt con el tono y los colores de la marca |
| Propuestas Reel/Story (v68) | El botón "Generar video" llena el prompt desde la propuesta y liga el resultado (`proposal_id`) |
| Flujo calendario + aprobación (v68) | El video terminado se adjunta a la actividad, igual que hoy un archivo |
| Consumo IA (pestaña de admin) | Agregar gasto en video por empresa y por mes |
| Patrón webhook sin JWT (`meta-webhook`) | Mismo despliegue y verificación de firma |

## 6. Riesgos

| # | Riesgo | Mitigación |
|---|---|---|
| **R1** | **Trabajo de otra sesión a medias** (v69 sin commit; aplicado o no, desconocido) | Antes de construir: verificar con tu autorización si v69 está en producción y retomar ese diseño en lugar de crear otro |
| **R2** | **Costo real por video**: cada clip cuesta dinero aunque al usuario no le guste | Cuota mensual (v69), botón con confirmación que muestra el costo en unidades, modelo barato por defecto (5 s, sin audio). Solo el super admin cambia cuotas |
| **R3** | **Precios cambiantes** del proveedor | La tabla de costos vive en datos, no en código; revisarla cada mes |
| **R4** | **Webhook falso o repetido** | Verificar la firma, ser idempotente por `request_id` (ya es `unique` en v69) y descargar el resultado solo desde la URL del proveedor |
| **R5** | **La URL del proveedor caduca** | Copiar el MP4 a Storage en el mismo webhook; el barrido de pg_cron reintenta |
| **R6** | **Derechos e imagen de personas**: animar fotos de terceros o de clientes | Solo fotos de la biblioteca de la empresa; aviso en pantalla de que se necesitan derechos sobre la foto; el prompt prohíbe imitar logos o personas ajenas (R11 de RFC-004) |
| **R7** | **Privacidad**: las fotos salen hacia fal.ai (EE. UU.) y Kling (Kuaishou) | Actualizar el aviso de privacidad: queda **pendiente de revisión legal** en `docs/legal/`. No se redacta texto legal en este RFC |
| **R8** | **Contenido rechazado** por los filtros del proveedor | Estado `error` con mensaje claro y la cuota se devuelve |
| **R9** | **Publicar en Meta no es posible** (R1 de RFC-004) | El video se descarga o se adjunta a la actividad; el usuario lo sube a Meta |

## 7. Fases

| Fase | Contenido | Entregable |
|---|---|---|
| **1** | Coordinación y datos: verificar v69 en producción (con autorización), cerrar su diseño y agregar costo y segundos | v69 aplicado y en commit, + migración pequeña |
| **2** | Dominio puro `_shared/media/` con adaptador Kling vía fal.ai y pruebas | Tipos, validación, costos y pruebas en verde |
| **3** | `generate-video`: sesión, rol, cuota, prompt con Claude, envío a la cola | Función desplegada; prueba con un clip real de 5 s |
| **4** | `media-webhook` + barrido pg_cron: firma, descarga a Storage, estados, devolución de cuota | Clip guardado en la biblioteca |
| **5** | UI en Contenido IA: "Animar foto", galería, cuota, estados, modo oscuro | Flujo completo desde la biblioteca |
| **6** | Propuestas Reel/Story → video, y video → actividad del calendario | Ligado a v68 |
| **7** | Admin: cuotas por empresa y gasto de video en Consumo IA | Control de costos |
| 8 (opcional) | Imágenes con IA (modelo de imagen en fal.ai) usando la misma cuota `imagen` de v69 | Según decisión 5 |

Cada fase se publica y se prueba antes de la siguiente, como en RFC-004.

**ADR nuevo:** al aprobarse, se propone un **ADR-024** "Proveedor de medios generativos detrás de una capa intercambiable (Kling vía fal.ai)". Complementa ADR-023, que cubre solo los modelos de texto.

## 8. Requisitos fuera del código (los hace el PO)

1. Crear la cuenta en **fal.ai** y cargar saldo; para probar alcanzan US$10.
2. Guardar la llave **tú mismo** como secreto `FAL_KEY` en Supabase (Edge Functions → Secrets). Nunca en el chat ni en el repo.
3. Autorizar, en su momento, la verificación de v69 en la base de datos.

## 9. Decisiones que necesito del PO

1. **Canal:** ¿Kling **a través de fal.ai** (recomendado, ya previsto en v69) o la **API directa de Kling**?
2. **Modelo por defecto:** ¿**Kling 2.6 Pro, sin audio** ($0.35 por 5 s, recomendado para empezar) o **Kling 4.0 en 1080p** ($1.18 por 5 s, más calidad)?
3. **Quién paga:** ¿MAHP paga los créditos y limita con cuotas (recomendado), o cada empresa conecta su propia llave?
4. **Cuota inicial:** ¿se mantienen **10 videos al mes** por empresa (v69) y la duración de 5 s por defecto, con 10 s opcional?
5. **Imágenes:** ¿entran en este RFC (fase 8) o solo video por ahora?
6. **Roles:** ¿quién puede generar videos? Recomendado: empresa y director; los colaboradores solo si la empresa lo permite.
7. **Trabajo de la otra sesión (v69):** ¿lo retomo y lo termino yo, o esa sesión sigue activa y debo coordinar con ella?

**Respuesta del PO (2026-12-10):**

| Decisión | Respuesta |
|---|---|
| 1 | Kling vía fal.ai |
| 2 | Kling 2.6 Pro, sin audio, como modelo por defecto |
| 3 | MAHP paga los créditos; se controla con cuotas |
| 4 | 10 videos al mes por empresa (v69); 5 s por defecto, 10 s opcional |
| 5 | *Sin respuesta todavía.* Valor provisional: solo video; las imágenes quedan para la fase 8 |
| 6 | *Sin respuesta todavía.* Valor provisional: empresa y director |
| 7 | Retomo v69 yo, como fase 1 |

---

## 10. Implementación (2026-12-10)

El PO pidió en la misma fecha imágenes y videos reales en Contenido IA y el **video animado con Claude**, y dejó toda la línea a una sola sesión. Esto reemplaza las respuestas provisionales de §9:
- **Decisión 5:** imágenes sí entran (FLUX.1 Kontext [pro]).
- **Decisión 6:** generan admin, director y colaborador. Las cuotas controlan el costo y los colaboradores tienen la pestaña Contenido IA.

| Pieza | Estado |
|---|---|
| v69: cuotas, generaciones, marca | Aplicada y probada (10/10 RLS) |
| v70: costo, guion, `animacion`, `video_animado`, cron de barrido | Escrita; se aplica con aprobación del PO |
| `_shared/media/fal.ts` + pruebas (12) | Pedidos, URLs de cola, resultados, firma Ed25519, token HMAC |
| `_shared/media/animacion.ts` + pruebas (6) | Esquema y validación del guion |
| `generate-image`, `generate-video`, `media-webhook`, `video-animado` | Escritas; se despliegan con `--no-verify-jwt` |
| UI: `contenidoMedia.js`, `animacionRender.js`, vista Imágenes y videos | Escrita |

**Campos de fal.ai verificados (2026-12-10):**
- Kontext usa `image_url`; multi usa `image_urls`; `aspect_ratio` solo acepta 21:9, 16:9, 4:3, 3:2, 1:1, 2:3, 3:4, 9:16 y 9:21.
- Kling usa `start_image_url`, `duration` "5" o "10" y `generate_audio`, que por defecto es **true**: se manda `false`.
- Los webhooks traen los encabezados `X-Fal-Webhook-*`. El JWKS está en `https://rest.fal.ai/.well-known/jwks.json` y la tolerancia es de ±300 s.

### Fuentes de precios (consultadas el 2026-12-10)

- fal.ai, páginas de modelo: [Kling 2.6 Pro](https://fal.ai/models/fal-ai/kling-video/v2.6/pro/image-to-video), [Kling 4.0](https://fal.ai/models/fal-ai/kling-video/v4/image-to-video/llms.txt), [Kling 2.1 Pro](https://fal.ai/models/fal-ai/kling-video/v2.1/pro/image-to-video/llms.txt), [Kling O3 4K](https://fal.ai/models/fal-ai/kling-video/o3/4k/image-to-video/playground), [guía Kling API](https://fal.ai/learn/tools/kling-api)
- Comparativas: [AIReiter](https://aireiter.com/blog/kling-api-pricing), [Developers Digest](https://www.developersdigest.tech/models/video-generation/kling), [Runway API pricing](https://docs.dev.runwayml.com/guides/pricing/)

## 11. Cambio de rumbo: solo Claude + navegador (2026-12-10)

El PO decidió no usar fal.ai: «Claude Opus 5.5 (el modelo del motor) + render en navegador, US$0.15–0.20».

- **Imagen:** Claude no crea fotos; diseña la pieza completa (composición, textos, fecha exacta de la oportunidad, colores de marca, equipos con nombre y colores, CTA) en un JSON validado por `validarDiseno` (`_shared/media/diseno.ts`). El navegador la dibuja al tamaño exacto con el logo y las fotos reales del negocio (`js/shared/disenoRender.js`) y la sube como PNG.
- **Video:** el video animado (§10) sigue igual. Kling queda fuera de la interfaz.
- **Costo:** solo Claude, ~US$0.10 por imagen y ~US$0.15 por video, al presupuesto de IA de la empresa (`ai_usage` use_case `video_animado`). Límite común: 20 diseños y videos por empresa cada 24 h. La cuota mensual de v69 (`media_quotas`) ya no se consume.
- **Pendiente del PO:** decidir si se borran `generate-image`, `generate-video`, `media-webhook`, el cron `media-barrido` y el secreto `FAL_KEY` (si se creó).

## 12. Modelo híbrido (2026-12-10, más tarde)

El PO decidió que fal.ai sí se use, pero solo para lo complejo:

| Necesidad | Motor | Costo |
|---|---|---|
| Publicación con textos exactos (fecha, promo, equipos, logo) | Claude + navegador (`diseno`) | ~US$0.10, presupuesto de IA |
| Video con textos exactos | Claude + navegador (`guion`) | ~US$0.15, presupuesto de IA |
| Foto nueva realista (sin textos) | FLUX.1 Kontext (`generate-image`) | US$0.04, cuota mensual |
| Movimiento realista a partir de una imagen | Kling 2.6 Pro (`generate-video`) | US$0.07/s, cuota mensual |

Combinación: «Poner textos con Claude» sobre una foto FLUX manda esa foto como `foto_ids` del diseño. La llave vive solo en el secreto `FAL_KEY` de Supabase (creada sin caducidad, sin lista de IP y limitada a los 4 modelos).

## 13. Video igual a una referencia (2026-12-10)

Pedido del PO: subir un video (o elegirlo de la biblioteca) para que MAHP haga uno igual con los datos de la oportunidad, como lo hacía a mano en la app de Claude. Claude no recibe video: el navegador toma 6 escenas a intervalos iguales y Claude las ve como imágenes (≈+US$0.02 por guion). El resultado usa las plantillas del render animado, así que reproduce estructura, ritmo, textos y colores, no la filmación original. Si es video propio, sus escenas pueden usarse como fotos.

## 14. Congruencia con el evento (2026-12-11)

Causa del reporte del PO: Claude solo sabía *cuántas* fotos había, no qué mostraban; había un solo fondo deportivo (fútbol), y la inspiración de FLUX podía heredar el contenido de otro evento. Arreglos: visión de las fotos del material, regla de congruencia en `SISTEMA_GUION` y `SISTEMA_DISENO`, plantillas `basquetbol` y `beisbol`. El PO pidió **no** atar FLUX al evento: la inspiración de FLUX se usa libremente. El logo no se recorta de los videos: se pide subirlo una vez a la Biblioteca de marca.

## 15. Escudos permitidos y logos sin fondo blanco (2026-12-11)

El PO pidió permitir escudos, logos y elementos de los equipos o del evento cuando él los sube (antes solo nombre y colores). Se le advirtió que son marcas registradas y decidió seguir. Claude asigna cada escudo a su equipo viendo las fotos. Los logos y escudos con fondo blanco se recortan en el navegador (relleno desde los bordes y borde suave), así que no aparece el recuadro blanco.

