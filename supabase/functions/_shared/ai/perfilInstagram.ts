// 📸 Calificación del perfil de Instagram (PO 2026-12-14). Funciones puras,
// sin IA: 0–100 con lo que Instagram da por su API (foto, nombre, biografía,
// enlace y fecha de las publicaciones). Lo que no se puede saber (giro o
// ciudad sin definir) queda sin valor y su peso se reparte entre lo demás.
// Instagram no da por API las historias destacadas, las publicaciones fijadas
// ni los botones de contacto: no se califican y la pantalla lo dice.

export interface DatosPerfil {
  nombre: string | null;
  usuario: string | null;
  biografia: string | null;
  sitio: string | null;
  tieneFoto: boolean;
  /** Fecha de la publicación más reciente; null = sin publicaciones; undefined = Instagram no lo dijo. */
  ultimaPublicacion: string | null | undefined;
  giro: string | null;        // clave de GIROS o texto libre si es «otro»
  ciudad: string | null;
  estado: string | null;
}

export interface ComponentePerfil { clave: string; nombre: string; peso: number; valor: number | null; detalle: string; consejo: string | null }
export interface CalificacionPerfil { score: number; componentes: ComponentePerfil[]; consejos: string[] }

export const MAX_BIO = 150;
const MIN_BIO = 60;

/** Raíces de palabras con las que la gente busca cada giro (sin acentos). */
const PALABRAS_GIRO: Record<string, string[]> = {
  restaurante: ['restauran', 'comida', 'cocina', 'taco', 'taquer', 'pizz', 'marisc', 'parrilla', 'hamburgues', 'sushi', 'desayun', 'brunch', 'antoj', 'platillo', 'carne', 'birria', 'alitas', 'fonda', 'buffet'],
  cafeteria: ['cafe', 'coffee', 'barista', 'espresso', 'postre', 'panader', 'reposter', 'brunch', 'desayun', 'matcha'],
  retail: ['tienda', 'boutique', 'ropa', 'moda', 'zapat', 'calzado', 'accesorio', 'regalo', 'muebl', 'joyer', 'papeler', 'ferreter', 'venta', 'envio', 'shop', 'store'],
  belleza: ['bellez', 'beauty', 'salon', 'estetic', 'spa', 'unas', 'nails', 'barber', 'maquilla', 'cabello', 'pestana', 'facial', 'corte', 'skincare'],
  servicios: ['servicio', 'asesor', 'consult', 'reparac', 'manten', 'instalac', 'limpieza', 'diseno', 'agencia', 'despacho', 'contador', 'abogad', 'marketing', 'eventos', 'solucion'],
  salud: ['salud', 'clinica', 'medic', 'doctor', 'dra', 'dental', 'dentist', 'odont', 'nutri', 'psicolog', 'terap', 'fisio', 'farmacia', 'hospital', 'consultorio', 'optica', 'veterinari'],
  educacion: ['escuela', 'colegio', 'curso', 'clase', 'academia', 'instituto', 'universidad', 'educa', 'taller', 'aprend', 'ingles', 'preescolar', 'capacita'],
  inmobiliaria: ['inmobiliari', 'bienes raices', 'casa', 'departamento', 'terreno', 'propiedad', 'renta', 'real estate', 'vivienda', 'credito'],
  automotriz: ['auto', 'carro', 'coche', 'taller', 'mecanic', 'llanta', 'refaccion', 'moto', 'detailing', 'agencia', 'seminuevo', 'vehicul'],
  bar: ['bar', 'cerve', 'mezcal', 'coctel', 'cocktail', 'drink', 'cantina', 'antro', 'pub', 'micheladas', 'musica en vivo', 'terraza'],
  hotel: ['hotel', 'hosped', 'habitacion', 'hostal', 'suite', 'resort', 'cabana', 'alojam', 'boutique', 'reserva'],
};
const VACIAS = new Set(['para', 'con', 'los', 'las', 'del', 'una', 'que', 'por', 'and', 'the', 'otro', 'venta', 'ventas', 'servicio', 'servicios', 'negocio', 'empresa']);

const plano = (t: string | null | undefined) => (t ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
/** La raíz aparece al inicio de una palabra («bar» no cuenta dentro de «embarazo»); las de 3 letras, como palabra completa. */
const contiene = (texto: string, raiz: string) =>
  new RegExp(`(^|[^a-z0-9])${raiz.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${raiz.length <= 3 ? '(?![a-z0-9])' : ''}`).test(texto);

export function palabrasDelGiro(giro: string | null): string[] {
  const g = plano(giro);
  if (!g || g === 'otro') return [];
  if (PALABRAS_GIRO[g]) return PALABRAS_GIRO[g];
  return [...new Set(g.split(/[^a-z0-9]+/).filter((p) => p.length >= 3 && !VACIAS.has(p)).map((p) => (p.length > 5 ? p.replace(/(es|s)$/, '') : p)))];
}

const ACCION = /\b(reserv|pide|pidelo|pidela|pedidos|orden[ae]|llama|llamanos|marca al|escrib[ei]|escribenos|manda|mandanos|envia(nos)?\b|agend|cotiz|compra|visitanos|ven a|ven por|conoce|descarga|registrate|inscrib|contactanos|contacto|whats|wa\.me|haz click|da click|clic|order|book)/;

export function calificarPerfil(p: DatosPerfil, ahora = Date.now()): CalificacionPerfil {
  const bio = (p.biografia ?? '').trim(), bioP = plano(bio), nombreP = plano(p.nombre), usuarioP = plano(p.usuario);
  const largo = Array.from(bio).length;
  const raices = palabrasDelGiro(p.giro);
  const ciudadP = plano(p.ciudad), estadoP = plano(p.estado);
  const c: ComponentePerfil[] = [];

  c.push(p.tieneFoto
    ? { clave: 'foto', nombre: 'Foto de perfil', peso: 10, valor: 100, detalle: 'Tiene foto.', consejo: null }
    : { clave: 'foto', nombre: 'Foto de perfil', peso: 10, valor: 0, detalle: 'Sin foto.', consejo: 'Sube tu logo como foto de perfil.' });

  // El campo «nombre» sirve para la búsqueda de Instagram.
  const distinto = !!nombreP && nombreP.replace(/[^a-z0-9]/g, '') !== usuarioP.replace(/[^a-z0-9]/g, '');
  const nombreBusca = raices.some((r) => contiene(nombreP, r)) || (!!ciudadP && nombreP.includes(ciudadP));
  const hayPistas = raices.length > 0 || !!ciudadP;
  c.push(!nombreP
    ? { clave: 'nombre', nombre: 'Nombre', peso: 15, valor: 0, detalle: 'El campo Nombre está vacío.', consejo: 'Llena el campo Nombre con tu marca y lo que vendes; Instagram lo usa en las búsquedas.' }
    : nombreBusca
      ? { clave: 'nombre', nombre: 'Nombre', peso: 15, valor: 100, detalle: `«${p.nombre}» incluye tu giro o tu ciudad.`, consejo: null }
      : !hayPistas
        ? { clave: 'nombre', nombre: 'Nombre', peso: 15, valor: distinto ? 100 : 50, detalle: `«${p.nombre}».`, consejo: distinto ? null : 'El Nombre repite tu usuario: aprovecha ese espacio para decir qué vendes.' }
        : { clave: 'nombre', nombre: 'Nombre', peso: 15, valor: distinto ? 60 : 40, detalle: `«${p.nombre}» no dice qué vendes ni dónde estás.`,
          consejo: `Agrega al campo Nombre qué vendes o tu ciudad${ciudadP ? ` (por ejemplo, «${p.nombre} | ${p.ciudad}»)` : ''}: ayuda a que te encuentren al buscar.` });

  c.push(!largo
    ? { clave: 'bio', nombre: 'Biografía', peso: 15, valor: 0, detalle: 'Sin biografía.', consejo: `Escribe tu biografía: qué vendes, dónde estás y qué debe hacer quien te visita (hasta ${MAX_BIO} caracteres).` }
    : { clave: 'bio', nombre: 'Biografía', peso: 15, valor: largo >= MIN_BIO ? 100 : Math.max(30, Math.round((largo / MIN_BIO) * 100)), detalle: `${largo} de ${MAX_BIO} caracteres.`,
      consejo: largo >= MIN_BIO ? null : `Tu biografía usa ${largo} de ${MAX_BIO} caracteres: aprovecha el espacio.` });

  const ofrece = raices.some((r) => contiene(bioP, r));
  c.push(!raices.length
    ? { clave: 'oferta', nombre: 'Qué ofreces', peso: 15, valor: null, detalle: 'Define tu giro en MAHP para revisarlo.', consejo: null }
    : { clave: 'oferta', nombre: 'Qué ofreces', peso: 15, valor: ofrece ? 100 : 0, detalle: ofrece ? 'La biografía dice qué vendes.' : largo ? 'No encontramos en la biografía palabras de tu giro.' : 'Sin biografía.',
      consejo: ofrece || !largo ? null : 'Di en la biografía, con palabras simples, qué vendes.' });

  const todo = `${bioP} ${nombreP}`;
  const ubicado = (!!ciudadP && todo.includes(ciudadP)) || (!!estadoP && todo.includes(estadoP));
  c.push(!ciudadP && !estadoP
    ? { clave: 'ciudad', nombre: 'Ubicación', peso: 10, valor: null, detalle: 'Define tu ciudad en MAHP para revisarlo.', consejo: null }
    : { clave: 'ciudad', nombre: 'Ubicación', peso: 10, valor: ubicado ? 100 : 0, detalle: ubicado ? 'Dice dónde estás.' : `No menciona ${p.ciudad ?? p.estado}.`,
      consejo: ubicado ? null : `Menciona ${p.ciudad ?? p.estado} en tu biografía.` });

  const llama = ACCION.test(bioP);
  c.push({ clave: 'accion', nombre: 'Llamado a la acción', peso: 10, valor: llama ? 100 : 0, detalle: llama ? 'Invita a hacer algo.' : 'No invita a hacer nada.',
    consejo: llama ? null : 'Termina la biografía con una invitación: «Reserva aquí 👇», «Pide por WhatsApp».' });

  const sitio = !!(p.sitio ?? '').trim();
  c.push({ clave: 'enlace', nombre: 'Enlace', peso: 15, valor: sitio ? 100 : 0, detalle: sitio ? 'Tiene enlace.' : 'Sin enlace.',
    consejo: sitio ? null : 'Agrega un enlace: tu WhatsApp, menú, reservaciones o página.' });

  if (p.ultimaPublicacion === undefined) {
    c.push({ clave: 'actividad', nombre: 'Actividad', peso: 10, valor: null, detalle: 'Instagram no dio la fecha de tus publicaciones.', consejo: null });
  } else {
    const dias = p.ultimaPublicacion ? Math.max(0, Math.floor((ahora - Date.parse(p.ultimaPublicacion)) / 86_400_000)) : null;
    const valor = dias === null ? 0 : dias <= 7 ? 100 : dias <= 14 ? 60 : dias <= 30 ? 30 : 0;
    c.push({ clave: 'actividad', nombre: 'Actividad', peso: 10, valor,
      detalle: dias === null ? 'Sin publicaciones.' : dias === 0 ? 'Publicaste hoy.' : `Última publicación hace ${dias} ${dias === 1 ? 'día' : 'días'}.`,
      consejo: valor === 100 ? null : 'Publica al menos una vez por semana: un perfil quieto parece cerrado.' });
  }

  const con = c.filter((x) => x.valor !== null);
  const peso = con.reduce((s, x) => s + x.peso, 0);
  const score = peso ? Math.round(con.reduce((s, x) => s + x.valor! * x.peso, 0) / peso) : 0;
  // Primero lo que más puntos recupera.
  const consejos = c.filter((x) => x.consejo).sort((a, b) => b.peso * (100 - b.valor!) - a.peso * (100 - a.valor!)).map((x) => x.consejo!);
  return { score, componentes: c, consejos };
}
