import { api } from './api.js';

// Estados con los nombres de Cami, prioridad y armado de la tarjeta (puro, sin
// imports, para poder probarlo con node: ver webReturnsDisplay.js).
export * from './webReturnsDisplay.js';

// Cambios y devoluciones web: etiquetas y consultas compartidas.
export const STATUS_LABELS = {
  pendiente_aprobacion: 'Pendiente',
  aprobada: 'Aprobada',
  recibida: 'Recibida',
  reintegro_pendiente: 'Reintegro pendiente',
  reintegrada: 'Reintegrada',
  rechazada: 'Rechazada',
  derivada_local: 'Derivada a local',
  cerrada: 'Cerrada',
};

export const STATUS_TONES = {
  pendiente_aprobacion: 'pending',
  aprobada: 'sent',
  recibida: 'sent',
  reintegro_pendiente: 'pending',
  reintegrada: 'done',
  rechazada: 'removed',
  derivada_local: 'transfer',
  cerrada: 'neutral',
};

export const KIND_LABELS = { cambio: 'Cambio', devolucion: 'Devolución' };
export const REASON_LABELS = { falla: 'Falla', disconformidad: 'Disconformidad' };

// Cantidad de solicitudes pendientes de aprobar (para el globito del menú).
export async function fetchPendingCount() {
  const data = await api('/admin/web-returns/count');
  return Number(data?.pending) || 0;
}

export const MODE_LABELS = {
  retiro_domicilio: 'Retiro a domicilio',
  envio_cliente: 'Lo envía el cliente',
  logistica_paga_cliente: 'Logística nuestra (paga el cliente)',
  derivado_local: 'Derivado a local',
};
export const PAYER_LABELS = { altorancho: 'Altorancho', cliente: 'Cliente' };
export const CHANNEL_LABELS = { whatsapp: 'WhatsApp', instagram: 'Instagram', manual: 'Manual' };
export const ZONE_LABELS = { amba: 'AMBA', interior: 'Interior' };

export const HISTORY_LABELS = {
  created: 'Creada',
  edited: 'Editada',
  evidence: 'Evidencia agregada',
  label: 'Etiqueta cargada',
  approve: 'Aprobada',
  reject: 'Rechazada',
  derive: 'Derivada a local',
  receive: 'Recibida',
  refundDone: 'Reintegro hecho',
  close: 'Cerrada',
  'stale-busy-cleared': 'Se liberó un proceso trabado',
  meta: 'Cambió prioridad o responsable',
  note: 'Nota interna',
  'approved-manual': 'Pasada a gestión (sin Odoo)',
};

export const PICKING_STATE_LABELS = {
  draft: 'borrador', waiting: 'en espera', confirmed: 'en espera', assigned: 'listo', done: 'validado', cancel: 'cancelado',
};

// Mismo tope que el servidor.
export const MAX_FILE_BYTES = 15 * 1024 * 1024;
export const FILE_ACCEPT = 'image/jpeg,image/png,image/webp,video/mp4,application/pdf';

// Un proceso trabado (más de 5 min, igual que el servidor) ya no bloquea.
const BUSY_STALE_MS = 5 * 60 * 1000;
export function isBusy(request, now = Date.now()) {
  const at = Date.parse(request?.busy?.at);
  return !!request?.busy && Number.isFinite(at) && now - at <= BUSY_STALE_MS;
}

// Prioridad y responsable: se pueden cambiar en cualquier estado.
export const updateWebReturnMeta = (id, body) =>
  api(`/admin/web-returns/${encodeURIComponent(id)}/meta`, { method: 'PATCH', body });

// Nota interna (nunca la ve el cliente).
export const addWebReturnNote = (id, text) =>
  api(`/admin/web-returns/${encodeURIComponent(id)}/notes`, { method: 'POST', body: { text } });

// Responsables posibles: usuarios admin activos del punto de venta.
export async function fetchAdminNames() {
  const users = await api('/admin/users');
  return [...new Set((Array.isArray(users) ? users : [])
    .filter((u) => u?.active !== false && (u?.role === 'admin' || u?.role === 'superadmin'))
    .map((u) => String(u.name ?? '').trim())
    .filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
}

export const webReturnAction = (id, action, body = {}) =>
  api(`/admin/web-returns/${encodeURIComponent(id)}/${action}`, { method: 'POST', body });

// Lee el archivo y lo manda como { base64, mimetype } (sin el prefijo data:).
export async function uploadWebReturnFile(id, target, file) {
  if (!file) throw new Error('Falta el archivo');
  if (file.size > MAX_FILE_BYTES) throw new Error('El archivo puede pesar hasta 15 MB');
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('No se pudo leer el archivo'));
    reader.readAsDataURL(file);
  });
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  return api(`/admin/web-returns/${encodeURIComponent(id)}/${target}`, { method: 'POST', body: { base64, mimetype: file.type } });
}

// Montos como los calcula el servidor al aprobar (antes de aprobar son una estimación).
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const r2 = (n) => Math.round(n * 100) / 100;
export function estimateMoney({ kind, returnLines = [], newLines = [], logistics = {} }) {
  const returnValue = r2(returnLines.reduce((s, l) => s + num(l.qty) * num(l.unitValue), 0));
  const newValue = kind === 'cambio' ? r2(newLines.reduce((s, l) => s + num(l.qty) * num(l.price), 0)) : 0;
  const ship = num(logistics?.shippingCharge);
  if (kind === 'cambio') {
    const net = r2(newValue - returnValue);
    return { returnValue, newValue, net, differenceToCollect: r2(Math.max(net, 0) + ship), refundPending: r2(Math.max(-net, 0)) };
  }
  return { returnValue, newValue, net: -returnValue, differenceToCollect: r2(ship), refundPending: returnValue };
}

// Plazo web (mismo cálculo que el servidor): días hábiles desde la compra, sin
// sábados, domingos ni feriados de la configuración. Solo informativo.
const DAY_MS = 86400000;
function arDay(value) {
  const s = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return Date.parse(`${s}T00:00:00Z`);
  const d = new Date(Date.parse(s) - 3 * 3600 * 1000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}
export function businessDaysBetween(from, to, holidays = []) {
  const a = arDay(from);
  const b = arDay(to);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  const hol = new Set((holidays || []).map(String));
  let n = 0;
  for (let t = a + DAY_MS; t <= b; t += DAY_MS) {
    const d = new Date(t);
    const dow = d.getUTCDay();
    if (dow === 0 || dow === 6 || hol.has(d.toISOString().slice(0, 10))) continue;
    n += 1;
  }
  return n;
}
export const isLateEstimate = (purchaseDate, at, webSettings) => !!purchaseDate
  && businessDaysBetween(purchaseDate, at, webSettings?.holidays) > (webSettings?.windowBusinessDays ?? 30);

// Destinos con ubicación cargada y el sugerido según el motivo (como el servidor).
export const destinationsOf = (webSettings) => (webSettings?.destinations ?? []).filter((d) => Number(d?.locationId) > 0);
export const suggestedDestination = (reason, webSettings) => webSettings?.defaultDestinationByReason?.[reason] ?? '';

export const ORIGIN_OPTIONS = ['IMPORTADO', 'NACIONAL', 'PROVEEDOR'];
