export async function renderizarResumen(supabaseClient, companyId, idContenedor, { sinCampanias = false } = {}) {
  if (!companyId) {
    console.error('[dashboard] renderizarResumen: companyId es undefined');
    return;
  }
  const cont = document.getElementById(idContenedor);
  if (!cont) {
    console.error('[dashboard] renderizarResumen: contenedor #' + idContenedor + ' no encontrado');
    return;
  }

  const skeleton = Array(4).fill(`
    <div class="stat-card skeleton-card">
      <div class="skeleton skeleton-line short"></div>
      <div class="skeleton skeleton-line mid" style="margin-top:8px;"></div>
    </div>`).join('');
  cont.innerHTML = skeleton;

  let hoy = new Date().toISOString().slice(0, 10);

  let [actividadesHoy, todasActividades, campaniasActivas, colaboradores, precisionIA] = await Promise.all([
    supabaseClient.from('actividades').select('id', { count: 'exact', head: true }).eq('company_id', companyId).eq('fecha', hoy),
    supabaseClient.from('actividades').select('status').eq('company_id', companyId),
    supabaseClient.from('campaigns').select('id', { count: 'exact', head: true }).eq('company_id', companyId).eq('status', 'activa'),
    supabaseClient.from('company_members').select('id', { count: 'exact', head: true }).eq('company_id', companyId).eq('role', 'collaborator').eq('active', true),
    // 🎯 Predictive Accuracy (v53): real con 5+ piezas medidas; antes, la estimada con el historial.
    supabaseClient.rpc('get_predictive_accuracy', { p_company_id: Number(companyId), p_days: 30 })
  ]);

  if (actividadesHoy.error)   console.error('[dashboard] actividadesHoy:', actividadesHoy.error.message);
  if (todasActividades.error)  console.error('[dashboard] todasActividades:', todasActividades.error.message);
  if (campaniasActivas.error)  console.error('[dashboard] campaniasActivas:', campaniasActivas.error.message);
  if (colaboradores.error)     console.error('[dashboard] colaboradores:', colaboradores.error.message);

  let total       = todasActividades.data ? todasActividades.data.length : 0;
  let completadas = todasActividades.data ? todasActividades.data.filter(a => a.status === 'completada').length : 0;
  let cumplimiento = total > 0 ? Math.round((completadas / total) * 100) : 0;
  let semaforo = cumplimiento >= 90 ? 'green' : cumplimiento >= 70 ? 'amber' : 'red';

  console.log('[dashboard] resumen —', {
    actividadesHoy: actividadesHoy.count ?? 0,
    cumplimiento:   cumplimiento + '%',
    campaniasActivas: campaniasActivas.count ?? 0,
    colaboradores:  colaboradores.count ?? 0
  });

  let tarjetas = [
    { numero: actividadesHoy.count || 0, etiqueta: '📅 Actividades hoy' },
    { numero: `${cumplimiento}%`, etiqueta: '📈 Cumplimiento', clase: semaforo, sub: `${completadas}/${total} completadas` },
    { numero: campaniasActivas.count || 0, etiqueta: '🔥 Campañas activas', clase: 'accent' },
    { numero: colaboradores.count || 0, etiqueta: '👥 Colaboradores' }
  ];
  if (sinCampanias) tarjetas = tarjetas.filter(t => !t.etiqueta.includes('Campañas activas'));
  let pa = precisionIA && !precisionIA.error ? precisionIA.data : null;
  let retro = pa?.retroactivo?.origen === 'retroactivo' ? pa.retroactivo : null;
  if (pa && (pa.n > 0 || retro?.precision != null)) {
    tarjetas.push(pa.n >= 5
      ? { numero: `${pa.precision}%`, etiqueta: '🎯 Predictive Accuracy', sub: `${pa.n} piezas medidas (30 días)` }
      : { numero: retro?.precision != null ? `≈${retro.precision}%` : '—', etiqueta: '🎯 Predictive Accuracy',
          sub: retro?.mae_base != null
            ? `estimada: ±${retro.mae} pts (adivinar: ±${retro.mae_base}) · ${pa.n}/5 reales`
            : `estimada con tu historial · ${pa.n}/5 medidas reales` });
  }

  cont.innerHTML = tarjetas.map(t => `
    <div class="stat-card ${t.clase || ''}">
      <div class="stat-label">${t.etiqueta}</div>
      <div class="stat-value">${t.numero}</div>
      ${t.sub ? `<div class="stat-sub">${t.sub}</div>` : ''}
    </div>
  `).join('');
}
