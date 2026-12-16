// Cambios web: cómo se muestran las solicitudes en el panel (nombres de Cami).
// Funciones puras, sin imports: se pueden probar con node directamente.
// Los estados internos no cambian; esto es solo lo que se ve.

export const DISPLAY_STATUSES = [
  { key: 'recibida_bot', label: 'Recibida por bot', tone: 'pending' },
  { key: 'pendiente_revision', label: 'Pendiente de revisión', tone: 'pending' },
  { key: 'en_gestion', label: 'En gestión', tone: 'sent' },
  { key: 'esperando_cliente', label: 'Esperando entrega del cliente', tone: 'sent' },
  { key: 'retiro_coordinar', label: 'Retiro a coordinar', tone: 'sent' },
  { key: 'producto_recibido', label: 'Producto recibido', tone: 'transfer' },
  { key: 'reintegro_pendiente', label: 'Cambio o reintegro pendiente', tone: 'pending' },
  { key: 'resuelto', label: 'Resuelto', tone: 'done' },
  { key: 'rechazada', label: 'Rechazada', tone: 'removed' },
  { key: 'derivada_local', label: 'Derivada al local', tone: 'neutral' },
];
const BY_KEY = Object.fromEntries(DISPLAY_STATUSES.map((s) => [s.key, s]));

// Estado interno que corresponde a cada estado de Cami (para pedirle al servidor).
export const DISPLAY_TO_STATUS = {
  recibida_bot: 'pendiente_aprobacion',
  pendiente_revision: 'pendiente_aprobacion',
  en_gestion: 'pendiente_aprobacion',
  esperando_cliente: 'aprobada',
  retiro_coordinar: 'aprobada',
  producto_recibido: 'recibida',
  reintegro_pendiente: 'reintegro_pendiente',
  resuelto: 'reintegrada,cerrada',
  rechazada: 'rechazada',
  derivada_local: 'derivada_local',
};

const BOT_CHANNELS = ['whatsapp', 'instagram'];
const UNTOUCHED_ACTIONS = ['created', 'evidence'];
const hasAssignee = (r) => String(r?.assignee ?? '').trim() !== '';

// ¿La creó el bot y nadie la tocó todavía? Con historial: solo 'created' (y
// 'evidence', que sube el bot). Sin historial (la lista puede no traerlo):
// usa `botUntouched` si el servidor lo manda; si no, se asume sin tocar.
export function isBotUntouched(r) {
  if (!BOT_CHANNELS.includes(r?.channel)) return false;
  if (typeof r?.botUntouched === 'boolean') return r.botUntouched;
  if (Array.isArray(r?.history)) return r.history.every((h) => UNTOUCHED_ACTIONS.includes(h?.action));
  return true;
}

// Estado de Cami: { key, label, tone }.
export function displayStatus(r) {
  const s = r?.status;
  if (s === 'pendiente_aprobacion') {
    if (hasAssignee(r)) return BY_KEY.en_gestion;
    return isBotUntouched(r) ? BY_KEY.recibida_bot : BY_KEY.pendiente_revision;
  }
  if (s === 'aprobada') return r?.logistics?.payer === 'cliente' ? BY_KEY.esperando_cliente : BY_KEY.retiro_coordinar;
  if (s === 'recibida') return BY_KEY.producto_recibido;
  if (s === 'reintegro_pendiente') return BY_KEY.reintegro_pendiente;
  if (s === 'reintegrada' || s === 'cerrada') return BY_KEY.resuelto;
  if (s === 'rechazada') return BY_KEY.rechazada;
  if (s === 'derivada_local') return BY_KEY.derivada_local;
  return { key: s ?? '', label: s ?? '—', tone: 'neutral' };
}

// ---- Prioridad ----
export const PRIORITIES = ['critica', 'alta', 'normal'];
export const PRIORITY_LABELS = { critica: 'Urgente', alta: 'Alta', normal: 'Normal' };
export const PRIORITY_TONES = { critica: 'removed', alta: 'pending', normal: 'neutral' };
export const priorityOf = (r) => (PRIORITIES.includes(r?.priority) ? r.priority : 'normal');

// ---- Tarjeta ----
export const isLocal = (r) => !!r?.cambioLocal || r?.purchase?.source === 'local';
export const sourceOf = (r) => (isLocal(r) ? 'local' : 'web');

// "Cambio web", "Devolución web", "Cambio local".
export function typeLabel(r) {
  const kind = r?.kind === 'devolucion' ? 'Devolución' : 'Cambio';
  return `${kind} ${isLocal(r) ? 'local' : 'web'}`;
}

// "Silla Tube verde x 2".
export function lineText(l) {
  if (!l) return '';
  const name = [l.name, l.color].map((v) => String(v ?? '').trim()).filter(Boolean).join(' ');
  const qty = Number(l.qty);
  return Number.isFinite(qty) && qty > 0 ? `${name} x ${qty}` : name;
}

// Producto de la tarjeta: la primera línea y cuántas más hay.
export function productSummary(r) {
  // La lista del servidor manda solo firstLine + returnLinesCount; el detalle, returnLines.
  const lines = Array.isArray(r?.returnLines) && r.returnLines.length ? r.returnLines : (r?.firstLine ? [r.firstLine] : []);
  if (!lines.length) return '';
  const total = Number(r?.returnLinesCount) || lines.length;
  const more = total - 1;
  return `${lineText(lines[0])}${more > 0 ? ` (+${more} más)` : ''}`;
}

// Reemplazo: lo que pidió el cliente (texto) o, si ya se eligió, el producto real.
export function replacementSummary(r) {
  const chosen = Array.isArray(r?.newLines) ? r.newLines : [];
  const requested = Array.isArray(r?.requestedNewLines) ? r.requestedNewLines : [];
  const lines = chosen.length ? chosen : requested;
  return lines.map(lineText).filter(Boolean).join(', ');
}

const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// "hace 3 días". `ms` es la fecha de creación en milisegundos.
export function ageText(ms, now = Date.now()) {
  if (ms == null || !Number.isFinite(ms)) return '';
  const diff = Math.max(0, now - ms);
  if (diff < HOUR) { const m = Math.floor(diff / MINUTE); return m <= 1 ? 'recién' : `hace ${m} min`; }
  if (diff < DAY) { const h = Math.floor(diff / HOUR); return `hace ${h} h`; }
  const d = Math.floor(diff / DAY);
  return d === 1 ? 'hace 1 día' : `hace ${d} días`;
}

// ---- Filtros y orden (los mismos que el servidor, por las dudas) ----
const PRIORITY_RANK = { critica: 0, alta: 1, normal: 2 };

// `toMs` convierte la fecha de creación (Timestamp, ISO o ms) a milisegundos.
export function sortReturns(rows, { recent = false, toMs = (v) => Date.parse(v) } = {}) {
  const at = (r) => { const t = toMs(r?.createdAt); return Number.isFinite(t) ? t : 0; };
  return [...rows].sort((a, b) => (PRIORITY_RANK[priorityOf(a)] - PRIORITY_RANK[priorityOf(b)])
    || (recent ? at(b) - at(a) : at(a) - at(b)));
}

// f: { priority, kind, reason, source, payer, assignee ('' todos, '-' sin responsable), display }.
export function filterReturns(rows, f = {}) {
  return rows.filter((r) => (!f.priority || priorityOf(r) === f.priority)
    && (!f.kind || r.kind === f.kind)
    && (!f.reason || r.reason === f.reason)
    && (!f.source || sourceOf(r) === f.source)
    && (!f.payer || r.logistics?.payer === f.payer)
    && (!f.assignee || (f.assignee === '-' ? !hasAssignee(r) : String(r.assignee ?? '').trim() === f.assignee))
    && (!f.display || displayStatus(r).key === f.display));
}

export const conversationUrl = (botConversationId) => (botConversationId
  ? `https://bot.altorancho.com/#/conversations?open=${encodeURIComponent(botConversationId)}`
  : null);
