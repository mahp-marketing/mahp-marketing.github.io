# MÓDULOS — Marketing Activity Hub Pro

> Capítulo 18 del `PROJECT-BLUEPRINT.md`. Inventario de módulos construidos en
> el producto operativo (la landing pública se trata aparte, brevemente, en
> el capítulo 17 — Ecosistema MAHP).
>
> Última actualización: 2026-07-08.

---

## Tabla resumen

| # | Módulo | Archivo(s) principal(es) | Roles con acceso | Estado |
|---|---|---|---|---|
| 1 | Autenticación y sesión | `login.html`, `js/login.js`, `js/supabaseClient.js` | Todos | ✅ |
| 2 | Gestión de empresas (Super Admin) | `admin.html`, `js/admin.js` | `super_admin` | ✅ |
| 3 | Sistema de invitaciones | `js/admin.js`, `js/empresa.js` | `super_admin`, `company_admin` | ✅ |
| 4 | Revocación / restauración de acceso | `js/admin.js`, `js/empresa.js` | `super_admin`, `company_admin` | ✅ |
| 5 | Auditoría de eventos | `js/admin.js` | `super_admin` | ✅ |
| 6 | Dashboard / resumen ejecutivo | `js/shared/dashboard.js`; tablero de `empresa.html`: `js/shared/tablero.js` + `tableroCalculo.js` | `company_admin`, `director` | ✅ |
| 7 | Calendario de actividades (admin) | `js/empresa.js` | `company_admin`, `super_admin` (vía impersonación) | ✅ |
| 8 | Calendario del colaborador | `js/colaborador.js` | `collaborator` | ✅ |
| 9 | Calendario del director (solo lectura) | `js/directivo.js` | `director` | ✅ |
| 10 | Campañas y objetivos (KPIs) | `js/shared/campanias.js`, `js/shared/kpis.js` | `company_admin`, `director` | ✅ |
| 11 | Reporte de avance de tareas | `js/colaborador.js`, `js/shared/detalleTarea.js` | `collaborator` (escribe), resto (lee) | ✅ |
| 12 | Completar tarea | `js/colaborador.js` | `collaborator` | ✅ |
| 13 | Evidencias (imagen/video) | `js/shared/evidencias.js` | `collaborator` (sube), resto (ve) | ✅ |
| 14 | Historial de tareas completadas | `js/shared/historialTareas.js` | `company_admin`, `director` | ✅ |
| 15 | Estrategias directivas | `js/shared/estrategias.js` | `company_admin` (publica), resto (lee) | ✅ |
| 16 | Seguidores por canal | `js/shared/seguidores.js` | `company_admin`, `director` | ✅ |
| 17 | Metas de seguidores | `js/shared/metasSeguidores.js` | `company_admin`, `director` (config.), `collaborator` (ve avance) | ✅ |
| 18 | Tabla de avances (empresa) | `js/shared/avances.js` | `company_admin`, `director` | ✅ |
| 19 | Gamificación (puntos y ranking) | `js/shared/gamificacion.js` | `company_admin`, `director` | ✅ |
| 20 | Notificaciones in-app | `js/ui.js` (`configurarNotificaciones`) | Todos los roles con sesión | ✅ |
| 21 | Generación de calendario con IA | `js/shared/ia.js` + Edge Function `generar-calendario` | `company_admin` | ✅ |
| 22 | Asignación masiva/individual de actividades | `js/empresa.js` | `company_admin` | ✅ |
| — | Adjuntos de archivo en propuestas | — | — | ⚪ Diseñado, no construido |
| — | Propuestas formales de calendario (Super Admin → empresa) | — | — | ⚪ Diseñado, no construido |
| — | Categorías de actividad personalizables por empresa | — | — | ⚪ Pendiente de decisión |

---

## Detalle por módulo

### 1. Autenticación y sesión
Login/signup con Supabase Auth (`login.html`). Al autenticar, `irADashboard()` consulta `profiles.role` y redirige con `roleHome(role)`. Cada página protegida llama `requireSession(rolesPermitidos)` (`js/supabaseClient.js`), que valida sesión + perfil + rol, y redirige si no corresponde. `resolveCompanyId()`/`resolveUserId()` resuelven a qué empresa/usuario aplica la página según el rol (el `super_admin` los toma de `?company_id=`/`?user_id=` en la URL).

**Multiempresa (`v24`, `ADR-021`)**: una cuenta puede pertenecer a varias empresas (`company_memberships`). `requireSession()` consulta `my_companies()`. Si la cuenta tiene más de una empresa, monta un selector en `.topbar-actions`, y `cambiarEmpresa()` llama a `switch_company()` y abre el panel del rol que la cuenta tiene en esa empresa. Si se revocó la empresa activa, salta sola a otra; si no le queda ninguna, cierra sesión. Invitar un correo que ya tiene cuenta lo agrega al momento (`mensajeInvitacionCreada()` lo indica). "Revocar" en la pestaña Equipo de `empresa.html` edita `company_memberships.active` (solo esa empresa); en el Panel Super Admin edita `profiles.active` (toda la plataforma).

### 2–5. Panel Super Admin
`admin.html`/`js/admin.js`, 4 pestañas: **Empresas** (crear, listar, enlace directo a "Ver panel operativo"), **Invitaciones** (invitar el primer `company_admin` de una empresa), **Usuarios** (listado global con todas las empresas y roles de cada cuenta, con la empresa activa en negritas; botón Revocar/Restaurar acceso en toda la plataforma, editando `profiles.active`), **Actividad** (lectura de `audit_log`, alimentado por triggers — nunca por el cliente directamente).

### 6. Dashboard / resumen ejecutivo
`renderizarResumen()` (`js/shared/dashboard.js`) — 4 tarjetas: actividades de hoy, % de cumplimiento (semáforo verde ≥90% / ámbar ≥70% / rojo <70%), campañas activas, colaboradores activos. Compartido entre `empresa.js` y `directivo.js`.

### 7–9. Calendarios
Los 3 calendarios (admin, colaborador, director) usan FullCalendar sobre la misma tabla `actividades`, filtrada distinto por rol:
- **Admin** (`empresa.html`): ve toda la empresa, `editable: true` (drag & drop cambia `fecha`), colorea por categoría y agrega borde naranja si `status = 'en_progreso'`. "Eliminar" una actividad (opción del clic en evento) es un **soft delete** desde `supabase_schema_v16.sql` — pone `deleted_at`, no borra la fila; el borrado físico quedó exclusivo de `super_admin` vía SQL Editor, sin botón en la interfaz.
- **Colaborador** (`colaborador.html`): solo `assigned_to = su usuario`, editable (puede reprogramar sus propias tareas), colorea por estado (gris/ámbar/verde).
- **Director** (`directivo.html`): toda la empresa, `editable: false` — vista de solo lectura, mismo esquema de color que el admin.

### 10. Campañas y objetivos
`toggleCampania()`/`cargarDetalleCampania()` (`js/shared/campanias.js`) expanden una fila de campaña mostrando sus objetivos (`kpis` filtrados por `campaign_id`, vía `js/shared/kpis.js`) y sus actividades relacionadas. El formulario "Agregar objetivo" solo aparece para quien tenga `permitirAgregarObjetivo: true` (hoy, solo `empresa.js`).

### 11–12. Avance y completar tarea
El colaborador reporta `progress_pct` + nota en `activity_updates`; un trigger sincroniza `actividades.progress_pct`/`status` automáticamente. "Marcar como completada" (`window.completarTarea`) fuerza `progress_pct=100`, `status='completada'`, bloquea edición futura (banner "ya no puedes editarla") y saca la tarea de la lista activa del colaborador (`.neq('status','completada')`).

### 13. Evidencias
Subida de imagen/video a Supabase Storage (bucket `evidencias`) + registro en la tabla del mismo nombre. Galería con miniaturas, distingue imagen (`<img>`) de video (ícono 🎬). Cada evidencia subida dispara +10 pts de gamificación.

### 14. Historial de tareas completadas
`renderHistorialTareas()` — tarjetas expandibles por tarea completada, mostrando evidencias + historial completo de avances de esa tarea. Reemplazó a un componente anterior más simple (`renderTareasCompletadas`, eliminado como código muerto tras esta migración).

### 15. Estrategias directivas
Texto guía (no accionable/con fecha) publicado por `company_admin`, visible de solo lectura para `director` y `collaborator`. Sin relación uno-a-uno con actividades — es contexto general.

### 16–18. Seguidores, metas y avances
- **Seguidores** (`seguidores.js`): reporta cambio de conteo por canal (`before_count`/`after_count`), calcula `delta`, historial completo por actividad/campaña.
- **Metas** (`metasSeguidores.js`): admin/director fijan `goal_total` (meta absoluta) y `goal_gain` (ganancia esperada) por canal; el colaborador ve su avance hacia ambas metas dentro de cada tarea.
- **Tabla de avances** (`avances.js`): log cronológico de todos los `activity_updates` de la empresa, con nombre del colaborador — vista rápida para admin/director sin entrar tarea por tarea.

### 19. Gamificación
`renderRanking()`/`renderTablaPuntos()` (`gamificacion.js`) — podio top 3, tabs Global/por campaña, insignias calculadas en el cliente (👑 top colaborador, 🔥 en racha ≥3 completadas, 📎 evidenciador, ⚡ veloz — esta última usando `points_log.action = 'completada_antes_fecha'` como fuente de verdad en vez de recalcular fechas). Puntos otorgados exclusivamente por triggers (§6 de `DATABASE.md`), nunca por el cliente.

### 20. Notificaciones
`configurarNotificaciones()` (`js/ui.js`) — campanita compartida por las 4 páginas con sesión; cuenta no leídas, marca todo como leído al abrir el panel. Alimentada por triggers al asignar actividad o reportar/editar avance.

### 21. Generación de calendario con IA
Formulario (canal, campaña, mes, frecuencia, contexto) → prompt a Groq (`llama-3.3-70b-versatile`) vía la Edge Function `generar-calendario` (valida sesión del usuario antes de llamar a Groq; la API key vive como secreto del lado del servidor). El resultado se revisa, se elige a qué colaborador asignarlo, y se publica como filas reales en `actividades`.

### 22. Asignación de actividades
Tres mecanismos conviven: (a) asignar al crear una actividad manualmente, (b) seleccionar colaborador al publicar un calendario generado por IA, (c) botón masivo "Asignar pendientes" + opción individual al hacer clic en un evento del calendario — ambos pensados para corregir actividades que quedaron sin `assigned_to`.

### 23. Eliminar pendientes en lote (solo Super Admin)
Card "🛠️ Eliminar actividades pendientes" en la pestaña Calendario de `empresa.html`, visible únicamente cuando `miPerfil.role === 'super_admin'` (herramienta de soporte de la plataforma, no del cliente). Lista las actividades con `status='pendiente'` de la empresa con checkbox por fila; el botón "Eliminar seleccionadas" llama a la función `soft_delete_actividades` vía `.rpc()` (`js/empresa.js`, `window.eliminarPendientesSeleccionadas`) — **soft delete, reversible**, mismo criterio que el resto del sistema (`DATABASE.md` §2, `v16`, fix de RLS en `v18`). No usa el permiso de borrado físico que `v16` reservó exclusivamente a `super_admin` vía SQL Editor — ese sigue sin exponerse en ninguna pantalla.

### 24. Guías didácticas y primeros pasos
`js/shared/guiaSecciones.js` (2026-12-08, identidad visual fase 2):
- `montarGuiasSecciones(panel, userId)`: tarjeta "¿Para qué sirve…?" arriba de cada pestaña de los 4 paneles (empresa, colaborador, directivo, admin), con texto fijo en el módulo. "Entendido" la oculta y "❔ ¿Para qué sirve esta sección?" la reabre; se recuerda en `localStorage` por usuario, panel y pestaña. No toca la base de datos.
- `renderPrimerosPasos()`: tarjeta "🚀 Primeros pasos" en el Resumen de `empresa.html`. Cinco pasos calculados con datos reales y RLS normal: cuentas de Meta conectadas (`my_meta_connections`), entradas de conocimiento de la IA (`knowledge_entries`), colaboradores o directivos (`company_members`), campañas y actividades. Cada paso pendiente lleva a su pestaña. Desaparece al completar todo o con "Ocultar" (`localStorage`), y se recalcula al volver al Resumen.
- Las pantallas vacías principales (conversaciones, campañas, actividad reciente, tareas, estrategias, colaboradores, historial) explican qué hacer (`.empty-ayuda`).

### 25. Contenido IA (v65)
`js/shared/contenidoIA/` + Edge Function `contenido-ia` + `_shared/ai/contenidoIA.ts` (diseño: `docs/MODULO-CONTENIDO-IA.md`). Pestaña "Contenido IA" de `empresa.html`, cargada al abrirla (también incluye 🔥 Oportunidades, ver #26):
- **Biblioteca** (`biblioteca.js`): subida drag & drop al bucket `contenido-ia`, carpetas anidables (también se arrastra un archivo a una carpeta), tags, búsqueda sin acentos, filtros por tipo, tag, campaña y origen, vista de cuadrícula o lista, versiones con restauración, papelera, uso de almacenamiento y "Analizar con IA" (imágenes y PDF).
- **Acciones** (`acciones.js`): Constructor inteligente y 12 acciones con flujo guiado (qué, para quién, cómo, material). El catálogo llega del servidor. El resultado se divide en secciones que se pueden copiar o editar, más CTA y hashtags. Se puede guardar en la biblioteca, asignar a una campaña, llevar al calendario (`actividades`) o, en "Crear campaña", crear la campaña.
- **Agente** (`agente.js`): chat con hilos. Claude usa herramientas: buscar y leer activos (ve imágenes), campañas y mejor contenido de Meta. Propone borradores que el usuario guarda; nunca publica ni borra.
- **Campañas** (`campanias.js`): vista por campaña sobre `campaigns` con materiales, piezas generadas, actividades y métricas de Meta dentro de sus fechas.
- **Marca** (`marca.js`): `brand_profiles`, que toda generación usa automáticamente. Desde v73 (RFC-006 fase 1), "✨ Analizar marca" (Edge Function `inteligencia`) propone el manual campo por campo con fuente, y la empresa elige qué guardar.
- **🧠 Inteligencia** (v77, RFC-006; `js/shared/inteligencia/`, pestaña de `empresa.html` para el admin y el director):
  - 🎯 Asesor: Growth Score, planes semanal, mensual y trimestral con tareas que van al calendario, y preguntas.
  - 📊 Qué funciona: memoria con datos reales y tu giro en MAHP.
  - ✨ Marca: la misma vista de Contenido IA.
  - 🧠 Auditoría: Brand Score e informe estratégico.
  - 🚀 Competencia: competidores de Instagram y posicionamiento.
  - Edge Function `inteligencia`; las cifras las calcula código (`_shared/ai/cerebro.ts`) y la IA recomienda con nivel de evidencia (`_shared/ai/asesor.ts`).
- `index.js`: navegación interna y menú de comandos `Ctrl+K`. `comun.js`: estado, caché, URLs firmadas y utilidades.

### 26. 🔥 Oportunidades IA (v67–v68)
`js/shared/oportunidadesIA.js` + Edge Function `oportunidades` (`index.ts` y `datos.ts`) + `_shared/ai/oportunidades*.ts` (diseño: `docs/RFC-004-MOTOR-OPORTUNIDADES-IA.md`). Vive en la pestaña Contenido IA › 🔥 Oportunidades (vista `contenidoIA/oportunidades.js`).
- Detecta oportunidades a partir de "Próximas fechas" con 8 disparadores (cola `opportunity_jobs`), las clasifica en 8 categorías y les da una **prioridad explicada** (0–100, 9 factores, fórmula configurable).
- Elige el top 3 del día.
- Genera con Claude propuestas para Facebook, Instagram, Story, Reel e Imagen IA, usando la marca, la campaña afín, los prompts que funcionaron y las referencias visuales analizadas.
- Flujo: aprobar o rechazar, editar, programar (actividad en el calendario) y marcar publicada (con el resultado real).
- Propone ajustes de pesos que aprueba el administrador (ADR-015).

### 27. 🎨 Imágenes y videos con IA (v69–v70)
`js/shared/contenidoMedia.js` + `js/shared/animacionRender.js` + `js/shared/disenoRender.js` + Edge Function `video-animado` (acciones `diseno`, `guion`, `guardar`) + `_shared/media/` (`diseno.ts`, `animacion.ts`, `servicio.ts`). Modelo híbrido (PO 2026-12-10): Claude + navegador para diseños con textos exactos y videos animados; fal.ai (`generate-image` FLUX, `generate-video` Kling, `media-webhook`, `_shared/media/fal.ts`) para fotos realistas y video realista con la cuota mensual. Diseño: `docs/RFC-005-VIDEO-IA-KLING.md`. Contenido IA › Imágenes y videos (vista `contenidoIA/medios.js`) y dentro de las propuestas de Oportunidades.
- **Imagen:** FLUX.1 Kontext [pro] vía la cola de fal.ai. Usa text-to-image, kontext (1 referencia) o kontext/multi (2–4). 3:4 para 1080×1350 y recorte exacto al descargar.
- **Video realista:** Kling 2.6 Pro (imagen a video, sin audio, 5 o 10 s).
- **Video animado:** guion de Claude (`use_case video_animado`, 20 por día) dibujado y grabado en el navegador con 4 plantillas (partido, promo, evento, lanzamiento) y 7 escenas.
- Cuota mensual, Biblioteca de marca, Mis generaciones e Inspiración (marca = fiel, lo demás = estilo).
- El resultado se guarda en `content_assets` (`origin = generado`) y se liga a la propuesta (`proposal_assets.role = 'resultado'`).
- `media-webhook`: token HMAC + firma Ed25519 (JWKS de fal), idempotente, procesa en segundo plano. Incluye un barrido por cron.

---

## Módulos diseñados pero no construidos

- **Adjuntos de archivo en propuestas de calendario** — tabla `activity_files` + bucket de Storage, diseñado en Fase 8 de `FASES-APP.md`, nunca implementado.
- **Propuestas formales de calendario** (Super Admin arma una propuesta → empresa acepta/modifica/rechaza) — diseñado en Fase 5, la generación por IA terminó resolviendo una necesidad parecida por otro camino (publicación directa con revisión previa) sin llegar a construir el flujo de propuesta/aprobación original.
- **Categorías de actividad personalizables por empresa** — hoy fijas en código (Marketing/Operatividad/Mantenimiento/Inversión), pensadas para el primer cliente; identificado como necesario si se vende a giros distintos, sin decisión tomada todavía.
