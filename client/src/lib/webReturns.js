import { api } from './api.js';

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
