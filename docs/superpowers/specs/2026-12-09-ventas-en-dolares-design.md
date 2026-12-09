# Ventas en dólares en el POS — diseño

Fecha: 2026-12-09. Estado: aprobado por Joaquín (09/12), pendiente la prueba técnica.

## Para qué

Los locales cobran también en dólares billete. Administración quiere que esas ventas
queden en Odoo con el cobro en dólares (la factura en pesos), en la caja de dólares que
corresponde, y que el cajero no tenga que hacer cuentas: el POS trae la cotización.

## Lo que decidió el negocio (Joaquín + administración + contador, 09/12)

- **Cotización:** dólar **blue, promedio entre compra y venta**, **una por día**: la
  del día a las **9:00** (cuando abre el local). Todas las ventas en dólares del día
  usan esa. **Siempre automática**: el cajero no la corrige.
- Por ahora **todo con blue**, con y sin factura. Más adelante quizá: sin factura con
  blue y con factura con oficial. El diseño deja ese lugar (la fuente de la cotización
  se elige por modo de factura).
- **No hay lista de precios en dólares:** los precios salen de los de pesos de siempre,
  convertidos con la cotización y redondeados **a centavos**.
- **Medios de pago:** se pueden **mezclar** (ej. USD 30 en efectivo + el resto con
  tarjeta en pesos).
- **Descuento:** el efectivo en dólares lleva el **mismo descuento que el efectivo**.
  Con pagos mezclados rige la regla de hoy: se aplica el menor descuento de los medios
  elegidos.
- **Vuelto en pesos:** si paga con más dólares de lo que sale, el vuelto se da **en
  pesos** y sale de la caja de pesos. Ej.: sale USD 80, paga USD 100 → vuelto USD 20
  convertido a pesos con la cotización de la venta.
- **En Odoo se factura en pesos** (decidido 09/12: no hay lista en USD). Pedido y
  factura salen como siempre, en pesos; lo único en dólares es el **cobro**. El cobro en dólares va a **Caja Interna Dolar** (diario 45)
  si la venta es sin factura (interna) y a **Caja Mayorista Dolar** (diario 71) si es
  con factura.

## Cómo funciona hoy (relevado en el código y en Odoo)

- Nada del backend usa moneda en Odoo: pedidos, facturas y pagos van en pesos.
- Medios de pago en Firestore (`pos_payment_methods`), con `discountPct` y `odooJournal`;
  sin moneda. El descuento con pagos mezclados es el mínimo (`paymentDiscountPct`).
- La caja ya tiene un movimiento manual `ingreso_usd` (dólares que entran con su
  cotización), que no entra en el esperado del cierre: es lo único con dólares hoy.
- El cierre se cuenta por caja (con factura / sin factura), solo en pesos.
- En Odoo 16: la moneda del pedido sale de la **lista de precios** (`currency_id` es
  related). La factura toma la cotización de `res.currency.rate` **por día**
  (`l10n_ar_currency_rate` es de solo lectura). La última cotización USD cargada es del
  31/01/2025. **Nunca se emitió una factura en USD** en este Odoo.
- Fuente de la cotización: `https://dolarapi.com/v1/dolares/blue` devuelve
  `{ compra, venta, fechaActualizacion }` (sin clave).

## Diseño propuesto

### Qué es una "venta en dólares"
Una venta es en dólares cuando tiene al menos un pago **Efectivo USD**. Al elegirlo, el
POS toma la cotización del día, la guarda en la venta (`fx: { rate, compra, venta,
source: 'blue', date }`) y desde ahí muestra todo también en USD. Sacar el pago en USD
vuelve la venta a pesos.

### Cotización del día (decidido: una por día, la de las 9:00)
- Todos los días a las **9:00** (hora Argentina) el backend trae el blue de dolarapi,
  calcula `rate = round2((compra + venta) / 2)`, la guarda como **cotización del día**
  en Firestore (`pos_fx/<fecha>`: rate, compra, venta, source, fetchedAt) y la escribe
  en Odoo como `res.currency.rate` USD de ese día.
- **Respaldo:** si a las 9:00 falló (API caída, backend reiniciando), la primera venta
  en dólares del día la busca y la fija con el mismo cálculo (mi propuesta). Nunca se
  reescribe en el día una cotización ya fijada.
- Sin cotización del día no se puede confirmar una venta en dólares.
- Se muestra en el cobro y en el ticket: "Cotización blue del 09/12: $1.660".

### Precios y totales
- El POS calcula todo en pesos como hoy (incluidos descuentos, gift cards, envío).
- Totales en USD: `usd = round2(pesos / rate)` para el total a cobrar y para cada pago.
- Pagos mezclados: cada pago se carga en su moneda (USD para Efectivo USD, pesos para
  el resto); la suma, pasada a pesos con la cotización, tiene que dar el total.

### Vuelto en pesos
- En el cobro, el pago en Efectivo USD acepta **"Recibido"** mayor a lo que le toca
  (ej. le toca USD 80, entrega USD 100). El POS muestra **"Vuelto: $ 33.200 (USD 20)"**
  con la cotización de la venta, redondeado a pesos enteros (mi propuesta: los pesos
  billete no tienen centavos).
- Caja: entran USD 100 a los dólares esperados y salen $ 33.200 de los pesos esperados,
  de la misma caja de la venta (con factura → caja con factura; sin factura → caja sin
  factura).
- Odoo: se registra el cobro de USD 100 en el diario 45/71 y un **pago saliente en
  pesos** del vuelto desde la caja de pesos del local (fiscal o interna), conciliado
  con el excedente, para que la factura quede pagada justo y cada caja cierre con lo
  que tiene. (A validar en la prueba técnica: cómo queda el asiento del excedente.)

### Medio de pago nuevo
`efectivo_usd` ("Efectivo USD") en `pos_payment_methods`, con `currency: 'USD'`,
`discountPct` igual al de efectivo y diario según el modo de la venta: interna → 45,
con factura → 71 (nuevos ajustes `usdJournals: { internal: 45, fiscal: 71 }`).
Una venta sin factura sigue exigiendo solo efectivo (pesos o dólares).

### Odoo (se factura en pesos)
- **Pedido y factura en pesos, sin cambios:** misma lista de precios, mismos precios,
  mismo descuento de efectivo, misma factura ARCA. No hace falta lista en USD ni
  factura en moneda extranjera.
- **Cotización en Odoo:** la del día ya está escrita a las 9:00 (o por la primera
  venta en dólares). Sirve para pasar el cobro en dólares a pesos. Antes de registrar
  el cobro, el POS verifica que la de Odoo de hoy coincida con la de la venta; si no,
  no registra y avisa.
- **Cobros:** el Efectivo USD se registra en el diario 45 (sin factura) o 71 (con
  factura) **en USD** (`currency_id` USD, monto en dólares) y Odoo lo aplica a la
  factura en pesos con la cotización del día. Los pagos en pesos van a sus diarios de
  siempre.
- **Centavos:** como `usd = round2(pesos / rate)`, USD × cotización puede no dar
  exacto el total en pesos (diferencia de centavos). Propuesta: el último pago cierra
  la diferencia o se acepta como diferencia de cambio; lo confirma la prueba técnica.

### Caja
- El cierre agrega **dólares esperados** por caja (con / sin factura), contados aparte
  de los pesos. Los pagos en USD ya quedan en los diarios 45/71 de Odoo al confirmar,
  así que la aprobación del cierre no genera asientos de dólares: solo controla el
  conteo.

### Lo que no cambia
Cambios/devoluciones, Directorio y gift cards siguen en pesos (una venta en dólares no
admite gift card ni cambio en esta primera versión).

## Decisiones abiertas (de administración / contador)

1. ~~Cotización por venta o por día~~ → **decidido 09/12: una por día, la de las
   9:00.**
2. ~~Lista de precios en USD~~ → **decidido 09/12: no hay; se factura en pesos.**
3. ~~Odoo de prueba~~ → ya no hace falta factura en USD: alcanza con la prueba técnica
   de abajo (un cobro en USD sobre una factura en pesos).

## Antes de empezar (prueba técnica)

Con OK de administración, en producción y con una venta chica: cargar la cotización
del día en Odoo, crear y facturar en pesos como hoy, registrar un cobro en USD en el
diario 71 (y otro en 45 sobre una sin factura) más uno en pesos, y revisar que la
factura quede pagada, cómo queda la diferencia de centavos y el asiento del vuelto en
pesos. Después, NC y cancelar cobros. Esto confirma el camino antes de escribir el
código.

## Lo que queda para quien lo construya
Nombres de campos, pantallas y textos, la forma exacta de los ajustes y la
reconciliación de centavos (la tolerancia de $1 del cobro hoy está en pesos; en USD
tiene que ser de centavos).
