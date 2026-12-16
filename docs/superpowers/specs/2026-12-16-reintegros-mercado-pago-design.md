# Reintegros por Mercado Pago y listado de reintegros — diseño

Fecha: 2026-12-16. Decidido con Joaquín (prueba con administración). Sigue a `2026-12-15-cobros-etapa-3-mercado-pago-design.md`: desde la etapa 3 cada cobro de Mercado Pago de una venta del POS guarda su `mpPaymentId` (`order.mp[key].paymentId`).

## Para qué

Hoy una devolución con plata a favor del cliente se resuelve en la caja con saldo a favor (bien) o con **reintegro** por un medio (`order.refund.cashBack`). El reintegro en efectivo el POS lo paga solo en Odoo (`refundCashStep`). Cualquier otro medio (tarjeta, QR, transferencia) el POS solo lo anota: alguien devuelve la plata a mano (anula en el posnet, devuelve desde el panel de Mercado Pago o transfiere), la nota de crédito queda **abierta** en Odoo y administración tiene que registrar el pago y conciliar la línea del extracto a mano. Administración no tiene ninguna lista de esos reintegros: solo ve el total por medio en la Caja del día.

Este trabajo:

1. **Devuelve la plata por la API de Mercado Pago al mismo medio con que se pagó** (tarjeta, QR, transferencia desde cuenta de Mercado Pago), cuando la compra original es una venta del POS con su pago de Mercado Pago identificado. La caja lo pide; **administración lo aprueba** con un botón.
2. **Registra el pago de la nota de crédito en Odoo** (diario 35) y, con la conciliación prendida, **concilia** la línea de devolución del extracto.
3. Da a administración un **listado de reintegros**: por aprobar, devueltos, conciliados y, sobre todo, los que hay que **hacer a mano**.

## Cómo es hoy (relevado el 2026-12-16, solo lectura)

- Devolución en la caja: líneas de devolución (`returnLines`) con `source` `app` (venta del POS: `purchaseId` = id de la orden original), `tpv` (POS viejo de Odoo), `web` o `manual` (sin ticket). Neto negativo → `validateRefund` exige repartir lo que se devuelve entre `cashBack: [{ methodId, amount }]` (cualquier medio activo menos saldo) y `credit` (saldo a favor).
- Al confirmar: nota de crédito por factura original (`returnSteps.creditNotes`), stock, y si hay efectivo `refundCashStep` paga las NC desde la caja del local.
- Extracto de Mercado Pago en Odoo (diario 35): las devoluciones vienen como líneas **negativas** `Devolución de cobro <id>`, `Devolución parcial de cobro <id>`, `Devolución parcial de dinero recibido <id>` (y `Devolución de pago <id>`, positiva, que es otra cosa). `<id>` es el **id del pago original** y el monto de la línea es **lo devuelto**. Verificado contra la API: posnet (`pos_payment` POINT), web (CHECKOUT) y transferencia desde cuenta de Mercado Pago (`money_transfer` PSP_TRANSFER) tienen devoluciones totales y parciales hechas. Hoy se concilian a mano.
- API: `POST /v1/payments/{id}/refunds` con `{ amount }` (sin monto = total) y header `X-Idempotency-Key`; responde el reembolso (`id`, `amount`, `status`). `GET /v1/payments/{id}` trae `transaction_amount_refunded` y `refunds[]`.

## Decisiones tomadas

1. **La caja pide, administración aprueba.** Confirmar la devolución en la caja no mueve plata de Mercado Pago: deja el reintegro **por aprobar**. María o Nancy tocan "Devolver por Mercado Pago" en el listado. Nunca sale plata sin ese clic.
2. **Al medio original.** El reintegro vuelve al pago de Mercado Pago de la compra (`refunds` sobre ese `paymentId`). No se elige otra tarjeta ni otra cuenta.
3. **Medios que se devuelven por Mercado Pago**: todo cobro de la compra con `paymentId` en `order.mp` (verificado o conciliado): débito, crédito, QR del posnet y transferencia. Si Mercado Pago rechaza una devolución (por ejemplo una transferencia desde un banco, `account_fund`, o un pago vencido para devolver), ese reintegro pasa a **a mano** con el motivo que da Mercado Pago.
4. **A mano**: todo reintegro que no sea efectivo y no se pueda devolver por Mercado Pago (compra `tpv`, `web` o sin ticket, compra del POS anterior a la etapa 3 o sin `paymentId`, rechazo de Mercado Pago). Aparece en el listado para administración, que lo hace como hoy y lo marca **hecho** con una nota. El POS no registra nada en Odoo para los hechos a mano (lo carga administración, como hoy).
5. **Efectivo no cambia** (`refundCashStep`). Saldo a favor no cambia: siempre se puede elegir, por cualquier parte del monto.
7. **El reintegro va obligatoriamente por el mismo medio con que se pagó** (decidido por Joaquín). Para compras del POS (`source: 'app'`) la caja solo ofrece como medios de reintegro los de la compra, cada uno hasta lo cobrado con ese medio menos lo ya reintegrado: pagó en efectivo → efectivo; con tarjeta, QR o transferencia → por Mercado Pago a ese mismo pago. Compra con varios medios: la caja reparte, con esos topes. `validateRefund` lo valida en el backend (no solo la pantalla). Compras `tpv`, `web` o sin ticket: no se conoce el medio en el POS; se puede elegir como hoy y lo que no sea efectivo queda `a_mano`.
8. **Rechazar** (para devoluciones cargadas con error): mientras un reintegro está `por_aprobar`, administración puede rechazarlo con motivo obligatorio; no sale plata y pasa a `a_mano` para corregirlo. Ya devuelto por Mercado Pago no se deshace desde el POS. La anulación completa de devoluciones en la caja queda fuera (decisión tomada por recomendación; Joaquín puede cambiarla).
6. **Prueba técnica** antes de usarlo: devolver por API los $80 de la transferencia de BL-0020 y los $100 del posnet de prueba de BL-0021 (plata de Joaquín), con su permiso en ese momento. Confirma que la API devuelve transferencias y pagos del posnet, y cómo aparecen en el extracto.

## Objetivos

- Un reintegro de una compra del POS pagada por Mercado Pago llega al cliente con un clic de administración, sin entrar al panel de Mercado Pago ni al posnet.
- La nota de crédito queda pagada en Odoo (diario 35) y, con la conciliación prendida, la línea de devolución del extracto queda conciliada sola.
- Administración ve en un solo lugar todos los reintegros que no son en efectivo y en qué estado está cada uno.

## No objetivos

- Devoluciones web (`posWebReturns`, Cami): tienen su propio circuito. Se suman después si sirve.
- Que la caja devuelva sola, sin aprobación (descartado: decisión 1).
- Devolver a otro medio que el original, o transferir a un CBU desde el POS.
- Comisiones o costos que Mercado Pago descuente o reintegre por la devolución (otras líneas del extracto, como hoy).

## Anti-objetivos (sería un fracaso aunque funcione)

- **Devolver dos veces** la misma plata (doble clic, reintento, dos administradores a la vez, la tarea que reintenta).
- Devolver **más de lo pagado** en ese pago de Mercado Pago, sumando devoluciones anteriores (por el POS o a mano desde el panel).
- Devolver a un pago que **no es de esa compra**.
- Que un reintegro quede "devuelto" en el POS sin que Mercado Pago lo haya hecho, o al revés.

## Diseño

### Datos

En la orden de devolución, `order.mpRefunds`: un mapa por pago de Mercado Pago a devolver.

```
mpRefunds: {
  "<paymentId>": {
    purchaseOrderId, purchaseNumber, key,          // cobro de la compra (order.mp[key])
    amount,                                        // a devolver por este pago
    status: 'por_aprobar' | 'devolviendo' | 'devuelto' | 'conciliado' | 'a_mano' | 'hecho',
    refundId?, refundedAt?, approvedBy?,           // devuelto
    odooPaymentId?,                                // pago de la NC en el diario 35
    reason?, doneBy?, doneNote?,                   // a mano / hecho
  }
}
```

Lo que no va por Mercado Pago queda en `order.mpRefunds` con una clave `manual:<methodId>` y estado `a_mano`, así el listado sale de un solo campo.

`mpRefundOpen: true` mientras alguno no esté en `conciliado` o `hecho` (para consultar sin recorrer todo).

### Caja (al confirmar la devolución)

Sin cambios en la pantalla de la caja salvo un aviso: si el reintegro es con un medio distinto de efectivo, la caja muestra "El reintegro por Mercado Pago lo aprueba administración" o "Este reintegro lo hace administración a mano". Al confirmar, el POS arma `mpRefunds` (función pura):

- Monto a devolver por Mercado Pago = suma de `refund.cashBack` que no es efectivo.
- Pagos disponibles: los cobros de las compras `source: 'app'` de la devolución con `paymentId` y estado verificado o conciliado. Cada uno con su **saldo devolvible** = monto del cobro − lo ya devuelto por el POS (otros `mpRefunds` ligados a ese pago, en cualquier devolución).
- Se reparte en el orden de los cobros de cada compra, hasta su saldo devolvible. Lo que no entra queda `manual:<methodId>` `a_mano` ("sin pago de Mercado Pago para devolver").

### Administración aprueba ("Devolver por Mercado Pago")

1. Transacción en Firestore: el reintegro tiene que estar `por_aprobar`; pasa a `devolviendo` con `approvedBy`. Si ya no está `por_aprobar`, error "Ese reintegro ya se está devolviendo o ya se devolvió". Esto evita el doble clic y dos administradores a la vez.
2. Antes de devolver, `GET /v1/payments/{id}`: tiene que estar aprobado o parcialmente devuelto, y `transaction_amount − transaction_amount_refunded ≥ amount` (cubre devoluciones hechas a mano desde el panel). Si no alcanza → `a_mano` con el motivo.
3. `POST /v1/payments/{id}/refunds` con `{ amount }` y `X-Idempotency-Key = "pos-refund-<orderId>-<paymentId>"` (un reintento devuelve el mismo reembolso, no uno nuevo).
4. OK → `devuelto` con `refundId`. Rechazo de Mercado Pago → `a_mano` con el mensaje. Error de red o tiempo agotado → queda `devolviendo`; la tarea de cada 15 minutos lo resuelve: busca en `refunds[]` del pago uno con ese monto creado después de `approvedAt`; si está, `devuelto`; si no, reintenta con la **misma** clave de idempotencia.
5. Ya `devuelto`: el POS registra en Odoo el pago saliente de la NC en el diario 35, por ese monto, memo `<número> · Reintegro Mercado Pago · op <paymentId>` (método de pago saliente del diario 35; si la NC ya no tiene saldo, no registra y avisa). Reintentable: busca el pago por su memo antes de crear otro (como `registerChangePayment`).

### Conciliación

Con `MP_RECONCILE=1`, la tarea de cada 15 minutos busca, para cada reintegro `devuelto`, la línea **negativa** del diario 35 con `payment_ref` en `Devolución de cobro <id>`, `Devolución parcial de cobro <id>`, `Devolución de dinero recibido <id>`, `Devolución parcial de dinero recibido <id>` y `amount = −monto`. Si hay más de una igual, no concilia (queda para administración). Concilia contra el pago de la NC con la misma técnica que la prueba técnica de la etapa 3 (Task 6) → `conciliado`. Con la conciliación apagada queda en `devuelto` y administración concilia a mano como hoy, pero con el pago ya registrado.

### Listado de reintegros (Admin → Mercado Pago → pestaña "Reintegros")

Filtros: estado (por defecto "Por aprobar" + "A mano"), local, rango de fechas. Columnas: devolución (número, fecha, local), cliente y teléfono, compra original, medio y n° de operación, monto, estado. Acciones:

- **Por aprobar**: "Devolver por Mercado Pago" (con confirmación que repite monto, cliente y medio) y "Rechazar" (motivo obligatorio → `a_mano`).
- **A mano**: el motivo, y "Marcar hecho" con nota obligatoria (ej. "transferido al CBU del cliente el 17/12, pago cargado en Odoo").
- **Devuelto / Conciliado**: solo lectura, con el n° de reembolso y el pago de Odoo.

Los reintegros no en efectivo de devoluciones confirmadas **antes** de este cambio entran al listado como `a_mano` (migración una vez), para que administración vea lo que ya debe.

### Interruptor

`MP_REFUNDS=0` apaga el botón de aprobar (todo queda como hoy: a mano en el listado). Sin definir: prendido después de la prueba técnica.

## Precisiones (revisión del diseño contra el código)

- **Cliente de Mercado Pago**: hoy `normalizeMpPayment` descarta `transaction_amount_refunded` y `refunds[]`, y `createMpClient` solo lee. Se amplía la normalización (sin cambiar los campos que ya usa el cruce de cobros) y se agrega `refundPayment(id, amount, idempotencyKey)`.
- **Cobro original `devuelto`**: la tarea de la etapa 3 marca `devuelto` un cobro cuya API dice refunded. Un reintegro hecho por el POS no cambia `order.mp` de la compra; la tarea, al ver un pago `refunded` que tiene un `mpRefunds` del POS por el total, no lo marca como problema. Un cobro ya `devuelto` (a mano en el panel) no es devolvible.
- **Fuente de verdad del saldo devolvible**: la API (`transaction_amount − transaction_amount_refunded`), leída al aprobar. Al armar la devolución en la caja se usa además lo que ya está `por_aprobar`/`devolviendo` para ese pago, con un índice `pos_mp_refunds/{paymentId}` (suma reservada, en transacción) para que dos devoluciones de la misma compra no se pasen.
- **Sin nota de crédito** (facturación apagada o compra sin factura): el reintegro se devuelve igual; queda `devuelto` sin pago en Odoo y con aviso "registrar a mano en Odoo" en el listado.
- **Pago en Odoo**: el monto de cada reintegro se reparte entre las NC de la devolución por saldo abierto (mismo criterio que `refundCashStep`), memo `<número> · Reintegro Mercado Pago · op <paymentId>`.
- **Varias compras en una devolución**: lo que va por Mercado Pago se reparte entre las compras en proporción a lo devuelto de cada una, con tope en el saldo devolvible de sus pagos; lo que no entra, `a_mano`.
- **Compra que fue un cambio** (pagada en parte con saldo o NC): se devuelve por Mercado Pago hasta lo que se cobró por Mercado Pago; el resto `a_mano` con motivo.
- **Monto fijo**: el monto de un reintegro no se edita después de creado (la clave de idempotencia es por devolución y pago).
- **Migración**: solo devoluciones confirmadas desde el 01/12/2026 (el POS no se usaba antes en serio).
- **Conciliación que no aparece**: a los 7 días de `devuelto` sin línea en el extracto, el listado lo marca "conciliar a mano".

## Lo que queda al que construye

- Nombres de módulos y rutas (seguir el patrón de `posMpAdmin.mjs` / `posMpJob.mjs`).
- El diario y método de pago saliente exactos del diario 35 en Odoo (leer `outbound_payment_method_line_ids`).
- Cómo se ve la confirmación del botón y el aviso en la caja.
