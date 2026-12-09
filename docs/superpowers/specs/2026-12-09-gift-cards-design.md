# Gift cards en el punto de venta — diseño

Fecha: 2026-12-09. Repos: front en `punto-venta-altorancho/client`, backend en
`../Reportes/backend/pos*.mjs` (Railway, backend unificado).

## Para qué

Hoy en los locales cobran una gift card cargando en el POS de Odoo el SKU de la
gift (`GFT…`) con cantidad −1. El código casi nunca queda anotado y **nadie lo
marca como usado en Tiendanube**, así que la misma gift se puede volver a usar
(en la web o en otro local). Queremos que el POS propio valide el código contra
Tiendanube y lo desactive al usarlo, registrando en Odoo lo mismo que hoy.

## Cómo es hoy (relevado en Odoo, 2026-12-09)

- SKUs `GFT001AR`…`GFT016AN`, uno por monto ($5.000 a $350.000); precio de lista
  sin IVA (`lst_price × 1,21` = monto de la gift).
- Desde junio 2026: 35 facturas de locales (Belgrano, Las Lomas, Alcorta) con la
  línea GFT en −1; a veces dos gifts en la misma venta (−2, o dos SKUs).
- No hay medio de pago ni diario "gift card" en Odoo.
- Los códigos son cupones comunes de Tiendanube (tienda 2547699): `GF` + 10 hex,
  tipo `absolute` con el monto, `max_uses: 1`. Se usan enteros (sin saldo).

## Objetivos

1. Cargar uno o más códigos en el cobro y validarlos en Tiendanube.
2. Restar el monto del total; la diferencia se cobra con los medios de siempre.
3. Al confirmar, desactivar el código en Tiendanube (`valid: false`).
4. Odoo/factura igual que hoy: línea negativa del SKU GFT del monto.

## No objetivos (por ahora)

- Vender gift cards en el local / crear códigos en Tiendanube.
- Saldo parcial de una gift (se usa entera).
- Gift en una venta que también es un cambio (`returnLines`).

## Anti-objetivos

- Que un código quede usable después de una venta confirmada con él.
- Que la gift tome descuento de medio de pago o descuento extra.

## Enfoques considerados

- **A. Valor que se resta del total (elegido).** Bloque "Gift card" en el
  cobro; se resta al final, como el valor que vuelve en un cambio
  (`computeExchangeTotals`). Odoo: línea GFT en −1 sin descuento. Mantiene la
  factura como hoy y no se mezcla con productos/stock.
- B. Medio de pago "Gift card" (como "Saldo a favor"). Cambia la factura (sale
  por el total y la gift sería un pago); no existe medio en Odoo; reabre la
  consulta al contador por el IVA. Descartado.
- C. Escanear el SKU GFT como producto en −1. El descuento por medio de pago se
  le aplicaría a la gift y se mezcla con stock/reservas. Descartado.

## Reglas de negocio (decididas con Joaquín)

- La gift se usa entera. Compra (productos + envío + subida) **≥** suma de
  gifts; si es menor, no deja confirmar. Si es mayor, la diferencia se paga con
  cualquier medio (o combinación).
- El descuento por medio de pago (y el extra/cupón) se aplica **solo sobre la
  diferencia** de productos que paga el cliente, igual que en los cambios.
  Ej.: compra $150.000, gift $100.000, efectivo 15 % → cobra $42.500.
- Varias gifts por venta.

## Diseño

### Validación (backend, `GET`/`POST` del POS)

Busca el cupón en Tiendanube por código (normalizado: mayúsculas, sin
espacios). Válido si: existe, `code` empieza con `GF`, `type === 'absolute'`,
`valid === true`, `used < max_uses`, y no está tomado por otra venta del POS
(ver "reserva"). Devuelve `{ code, amount }` o un motivo legible ("no existe",
"ya fue usada", "está en otra venta", "no es una gift card").

Respeta las fechas del cupón (`start_date`/`end_date`): si en la web está
vencida, en el local también (aprobado por Joaquín). No se miran
`min_price` ni restricciones por categoría/producto.

También verifica que exista un producto GFT activo cuyo precio con IVA sea igual
al monto; si no, rechaza ("no hay SKU de gift card para $X").

### Reserva del código

Al agregarlo a la orden se guarda una reserva en Firestore (colección propia,
clave = código) con la orden que lo tiene. Otra orden no puede tomarlo. Se
libera si se quita de la orden o la orden se cancela/abandona (mismo criterio
que las reservas de stock de órdenes en `carrito`/`pendiente`/`error`).

### Totales

En la orden: `giftCards: [{ code, amount, productId, sku }]`. Nueva variante de
cálculo (o extensión de `computeTotals`) análoga a `computeExchangeTotals`:

- `gifts = Σ amount`
- `difference = max(0, products − gifts)`; % de medio de pago y extra solo
  sobre `difference`.
- `lineDiscountPct = (paymentDiscount + extra) / products` en las líneas de
  producto; la línea GFT va sin descuento.
- `total = goods + envío + subida`; `collect = total − gifts` (debe ser ≥ 0;
  si `gifts > total` → error y no confirma).
- Si `collect === 0`, la venta no necesita medios de pago.

### Confirmación

1. Revalidar cada código en Tiendanube.
2. Desactivar en Tiendanube (`PUT /coupons/{id}` con `valid: false`). Si falla,
   **la venta no se confirma** (se revierten los que ya se desactivaron en ese
   intento). Guardar en la orden un paso `giftSteps[code] = 'desactivado'` para
   que un reintento no repita.
3. Seguir con el flujo actual (pedido/factura en Odoo). Cada gift es una línea
   del SKU GFT, cantidad −1, `price_unit` = precio sin IVA, descuento 0,
   descripción `GIFT CARD <código>`.
   **Venta dividida en varios pedidos de Odoo** (`planOdooOrders`: local,
   Rolón…): cada gift va entera al pedido de mayor monto (productos con
   descuento + envío si lo lleva). Si las gifts no entran completas en un
   pedido sin dejarlo negativo, no deja confirmar. Nunca se reparte una gift
   entre pedidos. (Decidido con Joaquín.)
4. Si después falla Odoo, la orden queda en error/reintento como hoy; el código
   sigue desactivado y reservado por esa orden.

Si una orden que desactivó códigos se cancela sin llegar a facturarse, se
reactivan los códigos (`valid: true`) y se libera la reserva. Una venta ya
facturada no se anula desde la app (la NC la hace facturación): ahí el código
queda desactivado y, si corresponde devolverlo, administración lo reactiva a
mano en Tiendanube (aprobado por Joaquín; sin acción en el POS por ahora).

### Combinaciones

(Propuestas de Claude, aprobadas por Joaquín el 2026-12-09.)
- Lista **Directorio** y ventas **internas**: no se permite gift card.
- Lista **Decoradora**: igual que normal; la gift se resta sobre el precio de
  lista ya con el descuento de decoradora.
- **Saldo a favor**: se puede combinar; el monto a cubrir con saldo y medios
  es `total − gifts` (ajustar `assertCreditAllocationMatches`).

### Caja

La gift no es dinero: no genera movimientos de caja ni entra en el cierre.
Se muestra en el detalle de la venta y en el recibo ("Gift card GF… −$X").

### Front (`client`)

En el cobro de la caja: bloque "Gift card" con input de código + botón
Validar; lista de gifts cargadas con monto y botón quitar; resumen de totales
con la línea "Gift cards −$X" y "A cobrar". Mensajes de error claros.

## Restricciones

- Token de Tiendanube de producción con permiso `write_coupons` (confirmar en
  Railway antes de habilitar). El `.env` local tiene un token vencido.
- El POS todavía no está en uso real: se puede probar y deployar sin apuro.

## Queda para quien lo construya

- Nombres de endpoints, colección de reservas y forma exacta de los pasos.
- Si se extiende `computeTotals` o se agrega una función nueva.
- Textos de la UI.
