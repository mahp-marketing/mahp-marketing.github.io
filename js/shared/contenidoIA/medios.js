// Vista "Imágenes y videos" de Contenido IA (v69–v70): crear con IA, Biblioteca de marca y
// Mis generaciones. La lógica vive en js/shared/contenidoMedia.js (también la usan las propuestas).
import { ctx } from './comun.js';
import { renderImagenesVideos } from '../contenidoMedia.js';

export async function render(el) { await renderImagenesVideos(el, { sb: ctx.sb, companyId: ctx.companyId, rol: ctx.rol }); }
