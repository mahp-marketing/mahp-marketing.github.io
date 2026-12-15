// 🟢 Los 5 hashtags con mejores resultados, en verde (PO 2026-12-15).
// Solo cambia el color: no quita ni reordena hashtags. Orden:
//   1. los que la empresa ya usó, por el índice promedio de esas publicaciones
//      (hashtag_post_performance, 0–100 contra sus otras publicaciones),
//      acercado a 50 cuando hay pocas para que una sola no gane por suerte;
//   2. si faltan para llegar a 5, los medidos en Instagram, por Opportunity Score;
//   3. al final, los usados que rindieron por debajo de lo normal (50).
// Sin ningún dato no se marca: puede haber menos de 5 en verde.
const MAX_VERDES = 5;
const NEUTRO = 50, PESO_NEUTRO = 3;
const CACHE_MS = 5 * 60_000;

let cache = { cid: null, t: 0, propios: new Map(), medidos: new Map() };
let enCurso = null;   // { cid, p }

const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clave = t => String(t ?? '').trim().replace(/^#+/, '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, '');

/** Lee los resultados de la empresa (RLS). Si falla, la pantalla sigue sin verdes. */
export function cargarVerdes(sb, companyId) {
  const cid = Number(companyId);
  if (cache.cid === cid && Date.now() - cache.t < CACHE_MS) return Promise.resolve();
  if (enCurso?.cid === cid) return enCurso.p;
  const p = (async () => {
    try {
      const [a, b] = await Promise.all([
        sb.from('hashtag_post_performance').select('tag, indice').eq('company_id', cid).order('published_at', { ascending: false }).limit(1000),
        sb.from('hashtag_recommendations').select('tag, oportunidad').eq('company_id', cid).not('oportunidad', 'is', null),
      ]);
      if (a.error || b.error) throw new Error((a.error ?? b.error).message);
      const sumas = new Map();
      for (const f of a.data ?? []) { const k = clave(f.tag), x = sumas.get(k) ?? { s: 0, n: 0 }; x.s += Number(f.indice); x.n++; sumas.set(k, x); }
      cache = {
        cid, t: Date.now(),
        propios: new Map([...sumas].map(([k, x]) => [k, { valor: (x.s + NEUTRO * PESO_NEUTRO) / (x.n + PESO_NEUTRO), n: x.n }])),
        medidos: new Map((b.data ?? []).map(f => [clave(f.tag), Number(f.oportunidad)])),
      };
    } catch (e) {
      console.warn('[hashtags verdes]', e.message);
      if (cache.cid !== cid) cache = { cid, t: 0, propios: new Map(), medidos: new Map() };
    } finally { enCurso = null; }
  })();
  enCurso = { cid, p };
  return p;
}

/** Claves de hasta 5 hashtags de la lista con mejores resultados. */
export function mejores(tags) {
  const ks = [...new Set((tags ?? []).map(clave))].filter(Boolean);
  const propios = ks.filter(k => cache.propios.has(k)).sort((x, y) => cache.propios.get(y).valor - cache.propios.get(x).valor);
  const medidos = ks.filter(k => !cache.propios.has(k) && cache.medidos.has(k)).sort((x, y) => cache.medidos.get(y) - cache.medidos.get(x));
  const bien = k => cache.propios.get(k).valor >= NEUTRO;
  return new Set([...propios.filter(bien), ...medidos, ...propios.filter(k => !bien(k))].slice(0, MAX_VERDES));
}

const motivo = k => cache.propios.has(k) ? `Lo usaste en ${cache.propios.get(k).n} publicación(es)` : `Opportunity Score ${cache.medidos.get(k)}`;

/** ¿Va en verde? → atributos para un span ya existente. */
export const atributosVerde = (tag, verdes) => (verdes.has(clave(tag)) ? ` hash-verde" title="${motivo(clave(tag))}` : '');

/** Lista completa con los mejores en verde y su leyenda. `clase` = clase de cada hashtag. */
export function hashtagsHtml(tags, clase = '') {
  if (!tags?.length) return '';
  const v = mejores(tags);
  const items = tags.map(t => `<span class="${clase}${atributosVerde(t, v)}">#${esc(String(t).replace(/^#+/, ''))}</span>`).join(' ');
  return `${items}${v.size ? `<small class="hash-verde-ley">🟢 En verde: ${v.size === 1 ? 'el que tiene' : `los ${v.size} con`} mejores resultados.</small>` : ''}`;
}
