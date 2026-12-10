// Vista "🔥 Oportunidades" de Contenido IA (RFC-004, movida desde Inspiración por pedido del PO 2026-12-10).
// Adaptador: la lógica vive en ../oportunidadesIA.js.
import { ctx } from './comun.js';
import { renderOportunidadesIA } from '../oportunidadesIA.js';

export async function render(el) {
  await renderOportunidadesIA(ctx.sb, ctx.companyId, ctx.rol, el);
}
