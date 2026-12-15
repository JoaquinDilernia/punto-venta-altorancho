export const DELIVERY_LABELS = {
  ahora: 'Se lo lleva ahora', retira_local: 'Retira otro día en el local', envio: 'Envío a domicilio',
  retira_rolon: 'Retira en Rolón', retira_otro_local: 'Retira en otro local',
};
export const ORIGIN_LABELS = { stock: 'Stock del local', exhibicion: 'Exhibición', rolon: 'Rolón', web: 'Web' };
export const ORDER_STATUS = {
  carrito: { label: 'Carrito', tone: 'neutral' }, pendiente: { label: 'En caja', tone: 'pending' },
  error: { label: 'Con error', tone: 'removed' }, confirmado: { label: 'Confirmado', tone: 'done' },
  anulado: { label: 'Anulado', tone: 'removed' }, descartado: { label: 'Descartado', tone: 'neutral' },
};
export const AFIP_LABELS = {
  responsable_inscripto: 'Responsable inscripto (Factura A)', monotributo: 'Monotributo (Factura A)',
  exento: 'Exento (Factura B)', consumidor_final: 'Consumidor final (Factura B)',
};

// Provincia que se precarga al cliente según el local (código de Odoo):
// Las Lomas (San Isidro) → Buenos Aires; Belgrano y Alcorta → CABA.
export const DEFAULT_STATE_CODE_BY_LOCAL = { LL: 'B', BL: 'C', AL: 'C' };

const money = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 2 });
export const formatMoney = (n) => money.format(n ?? 0);
// Dólares: "US$ 40" o "US$ 30,03" (con centavos solo si los hay).
const dollars = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 });
const dollarsCents = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const formatUsd = (n) => `US$ ${(Number.isInteger(n ?? 0) ? dollars : dollarsCents).format(n ?? 0)}`;
// Día de una cotización ('2026-12-09') como "09/12".
export const fxDay = (date) => String(date ?? '').slice(5, 10).split('-').reverse().join('/');

// Precio con el descuento de un medio de pago (informativo para el vendedor).
export const priceWith = (price, pct) => Math.round(price * (1 - pct / 100) * 100) / 100;

export const currentMonth = () => {
  const d = new Date(Date.now() - 3 * 60 * 60 * 1000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};
