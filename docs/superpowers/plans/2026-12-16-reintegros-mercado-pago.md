# Reintegros por Mercado Pago y listado de reintegros — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que el reintegro de una devolución vuelva por el mismo medio con que se pagó, que lo que se pagó por Mercado Pago lo devuelva el POS por la API con la aprobación de administración (pagando la NC en Odoo y conciliando), y que administración tenga un listado de todos los reintegros, con los que hay que hacer a mano.

**Architecture:** Al confirmar la devolución (dentro de la transacción de `claimOrderForConfirm`) un planificador puro valida "mismo medio" con topes por compra y arma `order.mpRefunds`; un índice `pos_purchase_refunds/{purchaseId}` lleva lo ya reintegrado por cobro de cada compra. Administración aprueba desde la pestaña "Reintegros" de Admin → Mercado Pago: el servicio pasa `por_aprobar → devolviendo` en transacción, llama `POST /v1/payments/{id}/refunds` con clave de idempotencia y paga la NC en el diario 35. La tarea de cada 15 minutos resuelve los `devolviendo`, reintenta el pago en Odoo y (con `MP_RECONCILE=1`) concilia la línea de devolución.

**Tech Stack:** Backend Node ESM (`Reportes/backend`, `node --test`, Firestore, Odoo JSON-RPC, API de Mercado Pago). Front React + Vite (`punto-venta-altorancho/client`).

**Spec:** `docs/superpowers/specs/2026-12-16-reintegros-mercado-pago-design.md`

## Global Constraints

- Base del backend: rama `fix/mp-admin-dia` de Reportes (commit `a4addcf`, todavía sin push: trae `listMpDay` y el extracto con "Ingreso de dinero"/"Dinero recibido"). Base del front: `main` local (`2d8b40c` + spec). Nunca partir del `main` local de Reportes (tiene `cd399db`, que no se sube).
- Estados de `mpRefunds[k].status`: exactamente `'por_aprobar' | 'devolviendo' | 'devuelto' | 'conciliado' | 'a_mano' | 'hecho'`.
- Clave de idempotencia de Mercado Pago: `pos-refund-<orderId>-<paymentId>`. El monto de un reintegro no se edita después de creado.
- Memo del pago en Odoo: `<número> · Reintegro Mercado Pago · op <paymentId>`, diario 35 (`MP_JOURNAL_ID`), pago saliente con el método por defecto del diario (no "pago directo").
- Líneas del extracto de devolución (negativas, `amount = −monto`): `Devolución de cobro <id>`, `Devolución parcial de cobro <id>`, `Devolución de dinero recibido <id>`, `Devolución parcial de dinero recibido <id>`.
- Interruptor `MP_REFUNDS=0`: no se puede aprobar (todo queda en el listado). Sin definir: prendido. Expuesto al front como `settings.mpRefunds`.
- Migración: devoluciones confirmadas desde el `2026-12-01`. "Conciliar a mano": 7 días en `devuelto`.
- Ningún test toca Firestore, Odoo ni Mercado Pago reales. Nada escribe en Odoo de producción ni devuelve plata real fuera de la prueba técnica (Task 9), y esa solo con permiso explícito de Joaquín en ese momento. `MP_ACCESS_TOKEN` nunca se imprime ni se commitea.
- Textos de pantalla en castellano rioplatense, como el resto del POS.

## Review Focus

1. Doble aprobación (doble clic, dos administradores, la tarea reintentando a la vez) → una sola devolución en Mercado Pago. Test en Task 5.
2. Dos devoluciones de la misma compra confirmadas una tras otra → la segunda no puede pasarse del tope (índice). Test en Task 3.
3. Pago ya devuelto a mano desde el panel de Mercado Pago (`transaction_amount_refunded` > 0) → no se devuelve de más; pasa a `a_mano` con motivo. Test en Task 5.
4. Mercado Pago tarda o se corta después de devolver → queda `devolviendo` y la tarea lo encuentra en `refunds[]` sin devolver otra vez. Test en Task 7.
5. Compra con varios medios (efectivo + tarjeta) y devolución parcial → la caja no puede poner más efectivo que lo pagado en efectivo. Test en Task 2.

---

### Task 1: Cliente de Mercado Pago: devoluciones

**Files:**
- Modify: `Reportes/backend/posMp.mjs`
- Test: `Reportes/backend/test/posMp.test.mjs`

**Interfaces:**
- Produces: `normalizeMpPayment(raw)` agrega `refundedAmount: number` (de `transaction_amount_refunded`, 0 si falta) y `refunds: [{ id: string, amount: number, createdAt: string|null, status }]` (de `raw.refunds`, `[]` si falta). Los campos anteriores no cambian.
- Produces: `client.refundPayment(id, amount, idempotencyKey) → { id: string, amount: number, status }`. POST `https://api.mercadopago.com/v1/payments/{id}/refunds`, body `{ amount }`, headers `Authorization`, `Content-Type: application/json`, `X-Idempotency-Key`. Respuesta no-OK → error con `status` y `mpMessage` (el `message` del JSON de Mercado Pago, si viene).

- [ ] **Step 1: Tests que fallan**
  - `normalizeMpPayment: trae lo devuelto (refundedAmount, refunds)` con `transaction_amount_refunded: 43819.32`, `refunds: [{ id: 7, amount: 43819.32, date_created: '2026-12-10T10:00:00Z', status: 'approved' }]` → `refundedAmount 43819.32`, `refunds[0].id === '7'`; sin esos campos → `0` y `[]`.
  - `refundPayment: POST con monto y clave de idempotencia` con `fetchImpl` falso: verifica URL `.../v1/payments/900/refunds`, método `POST`, body `{"amount":80}`, header `X-Idempotency-Key: pos-refund-o1-900`, y devuelve `{ id: '55', amount: 80, status: 'approved' }`.
  - `refundPayment: rechazo → error con status y mpMessage` (400 con `{ message: 'Payment not refundable' }`).
- [ ] **Step 2:** `cd Reportes/backend && node --test test/posMp.test.mjs` → FAIL.
- [ ] **Step 3:** Implementar. Cambiar el comentario de cabecera ("solo lectura") por: lectura y devoluciones.
- [ ] **Step 4:** mismo comando → PASS.
- [ ] **Step 5:** `git commit -m "feat(mp): el cliente de Mercado Pago lee y hace devoluciones"`

### Task 2: Planificador puro de reintegros

**Files:**
- Create: `Reportes/backend/posRefundPlan.mjs`
- Test: `Reportes/backend/test/posRefundPlan.test.mjs`

**Interfaces:**
- Consumes: `paymentsOf(order)` (posCash.mjs), `mpPaymentsOf(order, methodsById)` / `isMpPayment` (posMpService.mjs), `TRANSFER_METHOD_ID`, `CASH_METHOD_ID`.
- Produces:
  - `purchaseRefundables(purchase, methodsById, refunded = {}) → [{ purchaseId, purchaseNumber, key, methodId, amount, available, paymentId: string|null }]` — un elemento por cobro de la compra (`key` = la de `mpPaymentsOf` para cobros de Mercado Pago, `methodId:detailId` para el resto; `saldo` excluido). `available = amount − refunded[key]`. `paymentId` solo si `purchase.mp[key]` está `verificado` o `conciliado` y tiene `paymentId`.
  - `refundCaps(returnLines, purchasesById, methodsById, refundedByPurchase) → { restricted: boolean, caps: { [methodId]: number } }` — `restricted` es true solo si todas las `returnLines` son `source: 'app'`; `caps` suma `available` por medio de las compras de la devolución.
  - `validateRefundMethods(refund, capsInfo, methodsById) → void` — si `restricted`: tira `"<Medio> no se usó en la compra: el reintegro va por el mismo medio con que se pagó"` o `"El reintegro por <Medio> puede ser hasta <pesos(cap)>"`.
  - `planRefunds({ order, refund, purchasesById, methodsById, refundedByPurchase }) → { mpRefunds, refundedDelta }` — `mpRefunds` según el spec ("Datos"); `refundedDelta: { [purchaseId]: { [key]: amount } }` con todo lo asignado (incluido efectivo, para el tope). Algoritmo:
    - Efectivo: solo suma a `refundedDelta` (repartido entre compras como abajo); no crea `mpRefunds`.
    - Cada medio no efectivo con monto `A`: se reparte entre las compras `app` que tienen ese medio en proporción a lo devuelto de cada una (`Σ qty·unitValue` de sus `returnLines`), redondeo a centavos con el resto en la última, tope `available`; dentro de la compra, en el orden de sus cobros. Pieza con `paymentId` → `mpRefunds[paymentId] = { purchaseOrderId, purchaseNumber, key, amount, status: 'por_aprobar' }` (si el mismo `paymentId` recibe dos piezas, se suman). Pieza sin `paymentId` o lo que no entra en ninguna compra → `mpRefunds['manual:<methodId>'] = { amount, status: 'a_mano', reason }` con `reason` `'Sin pago de Mercado Pago para devolver'` o `'La compra no es del POS'`.

- [ ] **Step 1: Tests que fallan** (compras armadas a mano, sin Firestore):
  - `purchaseRefundables: transferencia verificada con paymentId, tarjeta pendiente sin paymentId, efectivo; resta lo ya reintegrado`.
  - `refundCaps: devolución solo de compras del POS → restricted con topes por medio; con una línea tpv → sin restricción`.
  - `validateRefundMethods: compra en efectivo 10000 + crédito 20000, reintegro efectivo 12000 → error "El reintegro por Efectivo puede ser hasta $ 10.000"` (Review Focus 5).
  - `validateRefundMethods: medio que no está en la compra → "no se usó en la compra"`; saldo a favor (`credit`) siempre permitido.
  - `planRefunds: crédito 30000 sobre una compra con su pago 900 → mpRefunds["900"] por_aprobar 30000 y refundedDelta`.
  - `planRefunds: dos compras con tarjeta, devuelto 1/3 y 2/3 → reparto proporcional con tope`.
  - `planRefunds: compra que fue un cambio pagada 5000 por Mercado Pago, reintegro 8000 → 5000 por_aprobar + manual:<medio> 3000 a_mano "Sin pago de Mercado Pago para devolver"`.
  - `planRefunds: compra tpv con reintegro por tarjeta → manual:<medio> a_mano "La compra no es del POS"`.
- [ ] **Step 2:** `node --test test/posRefundPlan.test.mjs` → FAIL.
- [ ] **Step 3:** Implementar en `posRefundPlan.mjs` (sin I/O).
- [ ] **Step 4:** → PASS.
- [ ] **Step 5:** `git commit -m "feat(reintegros): planificador puro (mismo medio, topes por compra, reparto a Mercado Pago)"`

### Task 3: Confirmar la devolución: validar mismo medio, armar `mpRefunds` y reservar

**Files:**
- Modify: `Reportes/backend/posOrders.mjs` (`claimOrderForConfirm`, ~línea 803), `Reportes/backend/posRoutes.mjs`, `Reportes/backend/posConfig.mjs` o donde se arma `settings` para la caja (`posRoutes.mjs:139`)
- Test: `Reportes/backend/test/posOrders.test.mjs`

**Interfaces:**
- Consumes: Task 2.
- Produces:
  - Colección `pos_purchase_refunds/{purchaseOrderId}` = `{ byKey: { [key]: number }, updatedAt }` (lo ya reintegrado por cobro de esa compra). Constante `PURCHASE_REFUNDS = 'pos_purchase_refunds'` exportada desde `posRefundPlan.mjs`.
  - En la orden confirmada: `mpRefunds` (si hay reintegro no en efectivo) y `mpRefundOpen: true` si algún `mpRefunds` no está `conciliado`/`hecho`.
  - `GET /orders/:id/refund-options` (caja) → `{ restricted, caps }` (de `refundCaps`), para la pantalla.
  - `settings.mpRefunds` (`process.env.MP_REFUNDS !== '0'`), como `mpVerify`.

- [ ] **Step 1: Tests que fallan**
  - `claimOrderForConfirm: reintegro por un medio que no se usó en la compra → error "no se usó en la compra"` (compra `app` en efectivo, reintegro tarjeta).
  - `claimOrderForConfirm: reintegro por crédito de una compra pagada con su pago 900 → mpRefunds["900"] por_aprobar, mpRefundOpen true y pos_purchase_refunds/<compra>.byKey["credito:1"] = monto`.
  - `claimOrderForConfirm: segunda devolución de la misma compra no puede pasarse de lo que queda` (la primera reservó 20000 de 30000; la segunda con 15000 → error "puede ser hasta $ 10.000") (Review Focus 2).
  - `claimOrderForConfirm: reintegro solo en efectivo → sin mpRefunds; el índice suma el efectivo`.
  - `claimOrderForConfirm: venta común (sin devolución) no lee pos_purchase_refunds`.
- [ ] **Step 2:** `node --test test/posOrders.test.mjs` → FAIL.
- [ ] **Step 3:** En la transacción, si hay `exchange` y `refund`: leer con `tx.get` las compras `app` (`pos_orders/{purchaseId}`) y sus `pos_purchase_refunds`, antes de cualquier escritura; `validateRefundMethods`; `planRefunds`; escribir el índice con `tx.set(..., { merge: true })` sumando `refundedDelta`, y `mpRefunds`/`mpRefundOpen` en `update`. `validateRefund` (posReturns.mjs) no cambia. Ruta `refund-options` con el mismo cálculo fuera de transacción.
- [ ] **Step 4:** `node --test test/posOrders.test.mjs test/posReturns.test.mjs` → PASS.
- [ ] **Step 5:** `git commit -m "feat(reintegros): la devolución valida el mismo medio y deja los reintegros de Mercado Pago por aprobar"`

### Task 4: Caja: medios de reintegro limitados y aviso

**Files:**
- Modify: `punto-venta-altorancho/client/src/pages/caja/RefundBox.jsx` y su llamador (`PaymentBox.jsx` / `OrderDetail.jsx`)

**Interfaces:**
- Consumes: `GET /orders/:id/refund-options` → `{ restricted, caps }`.

- [ ] **Step 1:** Cuando `restricted`, el selector de medio de reintegro muestra solo los medios con `caps[methodId] > 0`, cada uno con "hasta $X"; el monto no deja pasar el tope (mensaje en el campo). Sin `restricted`, como hoy.
- [ ] **Step 2:** Aviso debajo del reintegro: si hay medio no efectivo y `settings.mpRefunds !== false`: "El reintegro por Mercado Pago lo aprueba administración y vuelve al mismo medio de pago". Si la devolución no es de compras del POS: "Este reintegro lo hace administración a mano".
- [ ] **Step 3:** `cd client && npx vite build` → OK. Probar a mano con una compra de prueba (dev) si hay entorno; si no, dejarlo anotado en el reporte.
- [ ] **Step 4:** `git commit -m "feat(caja): el reintegro solo ofrece los medios de la compra, con su tope"`

### Task 5: Administración: listar, aprobar, rechazar, marcar hecho

**Files:**
- Create: `Reportes/backend/posRefundAdmin.mjs`
- Modify: `Reportes/backend/posRoutes.mjs`
- Test: `Reportes/backend/test/posRefundAdmin.test.mjs`

**Interfaces:**
- Consumes: Task 1 (`refundPayment`, `getPayment` con `refundedAmount`), Task 6 (`payRefundInOdoo`, inyectado por `deps` para test).
- Produces:
  - `listRefunds({ status = null, localId = null, from = null, to = null }, deps) → [{ orderId, number, localId, date, customer: { name, docNumber, phone }, key, purchaseNumber, methodLabel, paymentId, amount, status, reason, refundId, odooPaymentId, odooWarning, approvedBy, doneBy, doneNote, reconcileByHand: boolean }]` (lee órdenes con `mpRefundOpen == true` más las cerradas en el rango de fechas `confirmedAt`; `reconcileByHand` = `devuelto` hace más de 7 días).
  - `approveRefund(orderId, { paymentId }, user, deps) → order`: con `MP_REFUNDS=0` error `"Los reintegros por Mercado Pago están apagados"`; transacción `por_aprobar → devolviendo` (`approvedBy`, `approvedAt`), si no estaba `por_aprobar` error `"Ese reintegro ya se está devolviendo o ya se devolvió"`; `getPayment`: no aprobado/parcialmente devuelto o `amount − refundedAmount < monto` → `a_mano` con motivo `"En Mercado Pago queda $X para devolver de ese pago"`; `refundPayment(paymentId, monto, 'pos-refund-<orderId>-<paymentId>')` → `devuelto` con `refundId`, `refundedAt`; rechazo con `status` 4xx → `a_mano` con `mpMessage`; error de red/5xx/timeout → queda `devolviendo` y error `"Mercado Pago no respondió: se reintenta solo"`. Después de `devuelto`, `deps.payRefundInOdoo(order, paymentId)` (nunca tira; guarda `odooPaymentId` u `odooWarning`).
  - `rejectRefund(orderId, { paymentId, reason }, user, deps)`: solo `por_aprobar`, motivo obligatorio → `a_mano` con `reason: 'Rechazado: <motivo>'`, `rejectedBy`.
  - `markRefundDone(orderId, { key, note }, user, deps)`: solo `a_mano`, nota obligatoria → `hecho` con `doneBy`, `doneNote`.
  - Las tres recalculan `mpRefundOpen`. Rutas (admins): `GET /admin/refunds`, `POST /admin/refunds/:id/approve`, `/reject`, `/done`.

- [ ] **Step 1: Tests que fallan**
  - `approveRefund: por_aprobar → devuelto con refundId y llama a Odoo` (MP falso con `refundedAmount 0`).
  - `approveRefund: dos aprobaciones a la vez → una sola llamada a refundPayment; la otra "ya se está devolviendo"` (Review Focus 1).
  - `approveRefund: el pago ya tiene 20000 devueltos a mano de 30000 y se piden 15000 → a_mano "queda $ 10.000"` sin llamar a refundPayment (Review Focus 3).
  - `approveRefund: Mercado Pago rechaza (400) → a_mano con el mensaje; 503 → queda devolviendo`.
  - `approveRefund: MP_REFUNDS=0 → error, no cambia nada`.
  - `rejectRefund / markRefundDone: estados y motivo obligatorio`.
  - `listRefunds: filtra por estado, local y fechas; devuelto de hace 8 días → reconcileByHand`.
- [ ] **Step 2:** `node --test test/posRefundAdmin.test.mjs` → FAIL.
- [ ] **Step 3:** Implementar (seguir el patrón de `posMpAdmin.mjs`: `updateEntry` en transacción, `httpError`).
- [ ] **Step 4:** → PASS.
- [ ] **Step 5:** `git commit -m "feat(reintegros): administración aprueba, rechaza o marca hechos los reintegros"`

### Task 6: Pago de la NC en Odoo

**Files:**
- Create: `Reportes/backend/posRefundOdoo.mjs`
- Test: `Reportes/backend/test/posRefundOdoo.test.mjs`

**Interfaces:**
- Consumes: `registerInvoicePayment` y la búsqueda por memo de `posOdoo.mjs` (como `registerChangePayment`), `readMoveResiduals` (la que usa `refundCashStep`), `order.returnSteps.creditNotes`.
- Produces: `payRefundInOdoo(order, paymentId, deps) → { odooPaymentIds: number[], warning: string|null }` y guarda en `mpRefunds[paymentId]` `odooPaymentId` (el primero) / `odooWarning`. Reparte el monto entre las NC `posted` por saldo abierto (mismo criterio que `refundCashStep`); memo según Global Constraints (si hay más de una NC: sufijo ` · <nombre NC>`); antes de crear busca un pago con ese memo en el diario 35 (reintento). Sin NC `posted` → `warning: 'Sin nota de crédito: registrá el reintegro a mano en Odoo'`. NC sin saldo → `warning` y no registra. Nunca tira.

- [ ] **Step 1: Tests que fallan** (Odoo falso): una NC con saldo; dos NC repartidas; reintento que encuentra el pago por memo y no crea otro; sin NC → warning; Odoo falla → warning, no tira.
- [ ] **Step 2:** `node --test test/posRefundOdoo.test.mjs` → FAIL.
- [ ] **Step 3:** Implementar; conectar como `deps.payRefundInOdoo` por defecto en `posRefundAdmin.mjs`.
- [ ] **Step 4:** → PASS.
- [ ] **Step 5:** `git commit -m "feat(reintegros): el reintegro devuelto paga la nota de crédito en el diario 35"`

### Task 7: Tarea de 15 minutos: resolver, reintentar y conciliar

**Files:**
- Modify: `Reportes/backend/posMpJob.mjs` (`runMpCycle`, `defaultMpDeps`, `reconcileOrder`), `Reportes/backend/posMpOdoo.mjs`
- Test: `Reportes/backend/test/posMpJob.test.mjs`, `Reportes/backend/test/posMpOdoo.test.mjs`

**Interfaces:**
- Consumes: Tasks 1, 5, 6; `reconcileStatementLine` (sigue tirando hasta la Task 6 de la etapa 3).
- Produces:
  - `findRefundStatementLine(mpPaymentId, amount, odoo) → { id, amount, isReconciled } | null` en `posMpOdoo.mjs`: diario 35, `payment_ref in` las cuatro referencias de Global Constraints, `amount = −amount`; más de una → tira.
  - En `runMpCycle`, para órdenes con `mpRefundOpen == true`: `devolviendo` → `getPayment`; si en `refunds` hay uno con ese monto creado después de `approvedAt` → `devuelto` con su `id`; si no, `refundPayment` con la misma clave. `devuelto` sin `odooPaymentId` ni `odooWarning` → `payRefundInOdoo`. Con `MP_RECONCILE=1`: `devuelto` con `odooPaymentId` → `findRefundStatementLine` → `reconcileStatementLine` → `conciliado`.
  - `reconcileOrder` (cobros de la etapa 3): un pago `refunded` cuyo total está cubierto por `mpRefunds` del POS (índice `pos_purchase_refunds`) no se marca `devuelto` como problema.

- [ ] **Step 1: Tests que fallan**
  - `runMpCycle: devolviendo cuyo reembolso ya está en Mercado Pago → devuelto sin llamar a refundPayment` (Review Focus 4).
  - `runMpCycle: devolviendo sin reembolso en Mercado Pago → reintenta con la misma clave de idempotencia`.
  - `runMpCycle: devuelto sin pago en Odoo → payRefundInOdoo una vez`.
  - `runMpCycle: con MP_RECONCILE=1 y la línea "Devolución parcial de cobro <id>" → conciliado`; sin la línea → sigue devuelto.
  - `findRefundStatementLine: las cuatro referencias, monto negativo; dos iguales → tira`.
  - `reconcileOrder: cobro refunded cubierto por un reintegro del POS → no pasa a devuelto`.
- [ ] **Step 2:** `node --test test/posMpJob.test.mjs test/posMpOdoo.test.mjs` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** `npm test` → solo las 30 fallas conocidas de entorno (gift cards / `requireAuthOrSecret` / "el módulo Ventas corre dentro del servidor de Reportes").
- [ ] **Step 5:** `git commit -m "feat(reintegros): la tarea resuelve devoluciones cortadas, paga en Odoo y concilia"`

### Task 8: Pantalla "Reintegros" en Admin → Mercado Pago y migración

**Files:**
- Modify: `punto-venta-altorancho/client/src/pages/admin/MpView.jsx` (nueva pestaña `reintegros`; puede ir en un componente `RefundsTab.jsx` al lado)
- Create: `Reportes/backend/scripts/migrateRefunds.mjs`

**Interfaces:**
- Consumes: rutas de Task 5.

- [ ] **Step 1:** Pestaña "Reintegros": filtros estado (por defecto "Por aprobar" + "A mano"; opciones Todos, Por aprobar, Devolviendo, A mano, Devueltos, Conciliados, Hechos), local y rango de fechas. Columnas del spec. Acciones: "Devolver por Mercado Pago" con confirmación que repite monto, cliente y medio ("Se le devuelven $X a <cliente> en <medio> (op. <n>). No se puede deshacer."); "Rechazar" y "Marcar hecho" con texto obligatorio; `odooWarning` y "Conciliar a mano" visibles en la fila. Botón de aprobar oculto con `settings.mpRefunds === false`.
- [ ] **Step 2:** `cd client && npx vite build` → OK.
- [ ] **Step 3:** `migrateRefunds.mjs`: devoluciones `confirmado` con `confirmedAt >= 2026-12-01` y `refund.cashBack` no efectivo sin `mpRefunds` → `mpRefunds['manual:<methodId>'] = { amount, status: 'a_mano', reason: 'Anterior a los reintegros por Mercado Pago' }`, `mpRefundOpen: true`. Por defecto solo muestra cuántas tocaría (`--apply` para escribir). Test mínimo de la función pura que arma el cambio en `test/posRefundPlan.test.mjs`.
- [ ] **Step 4:** `git commit` en cada repo: `"feat(admin/mp): pestaña Reintegros"` / `"chore(reintegros): migración de reintegros anteriores a a_mano"`

### Task 9: Prueba técnica en producción (controlador, con Joaquín)

No la hace un subagente. Después de mergear y deployar, y **solo con permiso explícito de Joaquín en ese momento**:

- [ ] Correr `migrateRefunds.mjs` sin `--apply`, mostrar el conteo; con su OK, `--apply`.
- [ ] Devolución en la caja de BL-0020 (transferencia $80, op 195664730212) y de BL-0021 (crédito $100, op 195666497676, posnet de prueba) → quedan `por_aprobar` en el listado.
- [ ] Joaquín (o administración) aprueba cada una. Verificar en Mercado Pago el reembolso y en Odoo el pago de la NC en el diario 35.
- [ ] Al día siguiente, con el extracto importado: ver las líneas "Devolución de …" y conciliarlas (a mano o con la Task 6 de la etapa 3 si ya está).
- [ ] Anotar en la memoria `cobros-etapa3-mp` lo que salió (si Mercado Pago devolvió la transferencia y cómo aparece en el extracto).
