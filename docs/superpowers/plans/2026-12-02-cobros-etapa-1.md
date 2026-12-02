# Cobros etapa 1: cobro directo a la caja y n° de operación — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que el efectivo cobrado en el POS entre directo a la caja del local en Odoo (sin pasar por Recibos pendientes) al confirmar la factura, y que cada cobro de Mercado Pago lleve su número de operación.

**Architecture:** El POS ya registra el pago al confirmar (`payInvoiceStep` en `posConfirm.mjs`). Cambia el método de pago que usa: en diarios de tipo efectivo busca la línea de cobro entrante cuya cuenta es la propia caja ("cobro directo") y la pasa al asistente de Odoo; así el pago queda conciliado en el acto. El n° de operación es un dato más de cada pago (`operationNumber`), pedido según el medio (`operation: 'required' | 'optional' | null`) y escrito en el memo del pago en Odoo, para el cruce de la etapa 3.

**Tech Stack:** Backend Node ESM en `../Reportes/backend` (tests `node --test`), front React + Vite en `client/`.

**Spec:** `docs/cobros/propuesta-cobros-v4.html`, secciones 2, 3 y 8 (variante "cancelar al confirmar la factura", recomendada para efectivo y Mercado Pago). Publicada en https://claude.ai/artifact/5KP2UGJPmopSaN2SRsKSUP.

## Global Constraints

- Dos repos: backend en `../Reportes` (rama `feature/cobros-etapa1` desde `main`), front en este repo (rama `feature/cobros-etapa1` desde `main`).
- Nunca escribir en el Odoo de producción desde tests ni pruebas manuales; todo test usa `deps` falsos como los existentes en `test/posConfirm.test.mjs`.
- `payInvoiceStep` nunca tira: todo error es un aviso (contrato actual).
- Mercado Pago **no** usa cobro directo: su extracto se importa a mano y se duplicaría la plata. El cobro directo aplica solo a diarios `type = 'cash'`.
- Textos en castellano rioplatense, como el resto del POS.
- La configuración del método directo en Odoo la hace administración (Contabilidad → Diarios → caja → Pagos entrantes → línea "POS directo" con cuenta = cuenta de la caja). El POS no la crea.

## Review Focus

- Caja sin línea de cobro directo configurada → el pago se registra como hoy (Recibos pendientes) y la venta muestra un aviso que nombra la caja. Test en Task 1.
- Dos líneas directas en el mismo diario → usa la de id menor, siempre la misma. Test en Task 1.
- N° de operación con espacios, guiones o letras pegadas del ticket → se guardan solo los dígitos; vacío tras limpiar en un medio `required` → error con el nombre del medio. Test en Task 2.
- Pago dividido efectivo + tarjeta → el efectivo directo a la caja, la tarjeta a Mercado Pago con su n° en el memo. Test en Task 2.
- Reintento de "Reintentar factura" con un pago ya registrado → no duplica (contrato actual de `odooPayments`), también con n° de operación. Test en Task 2.

---

### Task 1: Cobro directo a la caja en Odoo

**Files:**
- Modify: `../Reportes/backend/posOdoo.mjs` (cerca de `registerInvoicePayment`, línea ~302)
- Modify: `../Reportes/backend/posConfirm.mjs` (`payInvoiceStep`, `defaultDeps`/`invoiceDeps` donde se arma `registerInvoicePayment`)
- Test: `../Reportes/backend/test/posOdoo.test.mjs`, `../Reportes/backend/test/posConfirm.test.mjs`

**Interfaces:**
- Produces: `pickDirectMethodLine(journal: {id, type, default_account_id: [id, name]}, lines: Array<{id, payment_type, payment_account_id: [id, name] | false}>) -> number | null` (puro, en `posOdoo.mjs`).
- Produces: `findDirectPaymentMethodLineId(journalId: number) -> Promise<number | null>` (lee `account.journal` y `account.payment.method.line` con `callKwReadWithRetry`; cache en memoria de 10 min por diario).
- Produces: `registerInvoicePayment(invoiceId, { journalId, amount, date, memo, paymentMethodLineId? })`: si viene `paymentMethodLineId`, va en el `create` del asistente como `payment_method_line_id`.
- Produces: `deps.findDirectPaymentMethodLineId` en las deps de `payInvoiceStep`.

- [ ] **Step 1: Tests de `pickDirectMethodLine`** en `test/posOdoo.test.mjs`:
  - `pickDirectMethodLine: en caja, la línea entrante con la cuenta de la caja` → journal `{id:66,type:'cash',default_account_id:[365,'Caja Interna Belgrano']}`, líneas `[{id:118,payment_type:'inbound',payment_account_id:[301,'Recibos pendientes']},{id:140,payment_type:'inbound',payment_account_id:[365,'Caja Interna Belgrano']},{id:119,payment_type:'outbound',payment_account_id:[365,'x']}]` → `140`.
  - `pickDirectMethodLine: banco nunca es directo` → mismo caso con `type:'bank'` → `null`.
  - `pickDirectMethodLine: sin línea directa → null` → solo la 118 → `null`.
  - `pickDirectMethodLine: dos directas → la de id menor` → ids 150 y 140 con cuenta 365 → `140`.
- [ ] **Step 2:** `node --test test/posOdoo.test.mjs` → FAIL (`pickDirectMethodLine` no existe).
- [ ] **Step 3:** Implementar `pickDirectMethodLine`, `findDirectPaymentMethodLineId` y el parámetro opcional de `registerInvoicePayment` en `posOdoo.mjs`.
- [ ] **Step 4:** `node --test test/posOdoo.test.mjs` → PASS.
- [ ] **Step 5: Tests de `payInvoiceStep`** en `test/posConfirm.test.mjs` (mismo estilo que `payInvoiceStep: registra lo cobrado…`, línea ~529):
  - `payInvoiceStep: con línea directa, el efectivo va con paymentMethodLineId` → `deps.findDirectPaymentMethodLineId = async (j) => j === 54 ? 140 : null`; pedido de Las Lomas pagado en efectivo; la llamada a `registerInvoicePayment` recibe `paymentMethodLineId: 140` y sin avisos.
  - `payInvoiceStep: caja sin línea directa → registra igual y avisa` → `findDirectPaymentMethodLineId` devuelve `null`; registra sin `paymentMethodLineId` y devuelve el aviso exacto `Efectivo: la caja de Odoo (diario 54) no tiene cobro directo; el cobro quedó en Recibos pendientes`.
  - `payInvoiceStep: si buscar la línea falla, registra igual sin línea` → `findDirectPaymentMethodLineId` tira; se registra el pago y el aviso es el mismo de arriba.
  - `payInvoiceStep: sin deps.findDirectPaymentMethodLineId se comporta como hoy` → el test existente sigue pasando sin cambios.
- [ ] **Step 6:** `node --test test/posConfirm.test.mjs` → FAIL en los tres nuevos.
- [ ] **Step 7:** En `payInvoiceStep`, antes de `registerInvoicePayment`, pedir la línea directa del `p.journalId` (con try/catch → `null`) y pasarla; si es `null` y el diario es `ctx.locale.cashJournalId` o `ctx.locale.internalCashJournalId`, sumar el aviso. Agregar `findDirectPaymentMethodLineId: odoo.findDirectPaymentMethodLineId` a las deps por defecto.
- [ ] **Step 8:** `npm test` en `../Reportes/backend` → todo PASS.
- [ ] **Step 9: Commit** (en `../Reportes`): `feat(cobros): el efectivo del POS entra directo a la caja de Odoo`.

### Task 2: N° de operación en los pagos

**Files:**
- Modify: `../Reportes/backend/posConfig.mjs` (`DEFAULT_PAYMENT_METHODS`, `validatePaymentMethod`)
- Modify: `../Reportes/backend/posOrders.mjs` (`validatePayments`, línea 74)
- Modify: `../Reportes/backend/posConfirm.mjs` (`planInvoicePayments` y el memo en `payInvoiceStep`)
- Test: `../Reportes/backend/test/posConfig.test.mjs`, `test/posOrders.test.mjs`, `test/posConfirm.test.mjs`

**Interfaces:**
- Consumes: `payInvoiceStep` de Task 1.
- Produces: método de pago con `operation: 'required' | 'optional' | null` (falta = `null`).
- Produces: cada pago validado `{ methodId, detailId, amount, operationNumber: string | null }` (solo dígitos).
- Produces: cada ítem de `planInvoicePayments` con `operationNumber`; memo `BL-0008 · Tarjeta crédito · op 188985161099` (sin ` · op …` cuando no hay número).

- [ ] **Step 1: Tests:**
  - `posConfig`: `validatePaymentMethod` con `operation: 'quizas'` → error `Pedido de n° de operación inválido`; con `'required'`, `'optional'` o sin el campo → sin ese error.
  - `posConfig`: en `DEFAULT_PAYMENT_METHODS`, `transferencia` tiene `operation: 'required'`, `debito` y `credito` `'optional'`, `efectivo` y `gocuotas` `null`.
  - `posOrders`: `validatePayments` limpia `'  1889-8516 1099 '` → `'188985161099'`; en medio `required` sin número (o `'--'`) tira `Falta el n° de operación de Transferencia`; en medio sin `operation` descarta el número (`null`); en `optional` vacío → `null`. Números de más de 20 dígitos → `N° de operación inválido para <medio>`.
  - `posConfirm`: `planInvoicePayments` lleva el `operationNumber` de cada pago; `payInvoiceStep` arma el memo con ` · op <n>`; en pago dividido efectivo + crédito, el efectivo va con línea directa y sin ` · op`, el crédito al diario 35 con su número; un reintento con `odooPayments` cargado no repite.
- [ ] **Step 2:** `npm test` → FAIL en los nuevos.
- [ ] **Step 3:** Implementar en `posConfig.mjs`, `posOrders.mjs` y `posConfirm.mjs`. En `validatePayments`, `operationNumber` no entra en la `key` de repetidos.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5: Commit** (en `../Reportes`): `feat(cobros): n° de operación en los pagos y en el memo de Odoo`.

### Task 3: Al sacar plata, elegir de qué caja sale

Pedido de administración (02/12): en gastos y retiros el cajero elige si la plata sale de la caja con factura o de la sin factura. Hoy solo los traspasos y las ventas se asignan a una caja (`computeCashSummary`, `cashByBox`); gastos y retiros restan solo del total. Es lo que después decide el diario de Odoo de cada egreso (etapa 2).

**Files:**
- Modify: `../Reportes/backend/posCash.mjs` (`buildPosCashMovement` línea ~80, `computeCashSummary` línea ~30)
- Modify: `client/src/pages/caja/CashDayView.jsx`, `client/src/pages/admin/CashSessionsView.jsx`
- Test: `../Reportes/backend/test/posCash.test.mjs`

**Interfaces:**
- Produces: movimiento `gasto` y `retiro` con `box: 'fiscal' | 'internal'` (obligatorio en los nuevos).
- Produces: `computeCashSummary(...).boxes` = `{ fiscal, internal, toInternal, toFiscal, unassigned }`; `unassigned` = gastos y retiros viejos sin `box` (no se restan de ninguna caja, se muestran aparte).

- [ ] **Step 1: Tests** en `test/posCash.test.mjs`:
  - `buildPosCashMovement: gasto y retiro piden de qué caja sale` → sin `box` tira `Elegí de qué caja sale la plata`; con `box: 'otra'` tira lo mismo; con `'internal'` devuelve el movimiento con `box: 'internal'`. `ingreso_usd` y `traspaso` no lo piden.
  - `computeCashSummary: gastos y retiros restan de su caja` → ventas fiscal 1000 e interna 500, gasto 100 `fiscal`, retiro 300 `internal` → `boxes.fiscal` 900, `boxes.internal` 200, `expectedCash` igual que hoy (apertura + 1500 − 400).
  - `computeCashSummary: movimientos viejos sin caja van a unassigned` → gasto 50 sin `box` → `boxes.unassigned` 50, `boxes.fiscal` y `boxes.internal` sin restarlo, `expectedCash` sí lo resta.
- [ ] **Step 2:** `node --test test/posCash.test.mjs` → FAIL en los nuevos.
- [ ] **Step 3:** Implementar en `posCash.mjs`; mensaje de error exacto `Elegí de qué caja sale la plata`.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** Front: en el formulario de gasto y retiro de `CashDayView`, dos botones obligatorios `Caja con factura` / `Caja sin factura` (mismos textos que el efectivo por caja que ya se muestra); en las listas de movimientos (caja y Admin → Cajas) mostrar de qué caja salió, y `Sin caja asignada` para los viejos.
- [ ] **Step 6: Commits:** backend `feat(caja): gastos y retiros eligen de qué caja sale la plata`; front `feat(caja): elegir caja en gastos y retiros`.

### Task 4: Front — pedir y mostrar el n° de operación

**Files:**
- Modify: `client/src/pages/caja/PaymentBox.jsx` (`MethodSelect`, `keyOf`, filas simple y dividido)
- Modify: `client/src/pages/admin/PaymentMethodsView.jsx`
- Modify: `client/src/pages/caja/OrderDetail.jsx`, `client/src/pages/admin/AdminHistoryView.jsx` (donde se listan los pagos)

**Interfaces:**
- Consumes: `operation` del medio y `operationNumber` del pago (Task 2).

- [ ] **Step 1:** En `PaymentBox`, al lado del medio (y del detalle), un input `N° de operación` (`inputMode="numeric"`, 16px, `aria-label="N° de operación"`) cuando el medio tiene `operation`; con `required`, placeholder `Obligatorio`; con `optional`, `Opcional`. Se manda en `payments[i].operationNumber` y entra en `keyOf`.
- [ ] **Step 2:** En `PaymentMethodsView`, un select `N° de operación`: `No se pide` / `Opcional` / `Obligatorio` → `operation` `null` / `'optional'` / `'required'`.
- [ ] **Step 3:** En el detalle del pedido (caja y admin), mostrar `op 188985161099` al lado del medio cuando lo hay.
- [ ] **Step 4:** `npm run build` en `client/` con `VITE_API_URL=https://reportes-production-db592274.up.railway.app` → build OK; probar con `npm run dev` contra el backend local: venta con transferencia sin número → muestra el error del backend; con número → se guarda y se ve en el detalle.
- [ ] **Step 5: Commit** (en este repo): `feat(cobros): n° de operación en caja y en medios de pago`.

### Task 5: Activación

- [ ] **Step 1:** Mergear las dos ramas a `main` y pushear (Railway deploya el backend desde `main` de `reportes-altorancho`, servicio `reportes` en `altorancho-ventas`).
- [ ] **Step 2:** Pedir a administración la línea "POS directo" en las cajas 54, 33, 67, 66, 79 y 80 (y la caja USD si se cobra en dólares). Verificar en solo lectura que `findDirectPaymentMethodLineId` devuelva un id para cada una.
- [ ] **Step 3:** En Admin → Medios de pago, marcar transferencia `Obligatorio` y débito y crédito `Opcional` (los medios de producción están en Firestore; los defaults solo aplican a una base nueva).
- [ ] **Step 4:** Build del front con la URL de arriba, verificar el bundle y pasarle `client/dist` a Joaquín para subir.
- [ ] **Step 5:** Primera venta en efectivo real: verificar en Odoo que el pago esté en la caja del local, conciliado, y que no aparezca en Recibos pendientes.

## Siguiente (aprobado por administración el 02/12): cambio de una compra sin factura que se paga con factura

**Caso:** compra sin factura en efectivo ($80, Caja Interna); el cliente la devuelve y se lleva algo de $100 pagando la diferencia con tarjeta. Hoy el POS hace NC interna de $80, factura fiscal de $100, aplica la NC a la factura y registra $20 con tarjeta. La cuenta corriente cierra, pero los $80 que respaldan una venta facturada siguen en la caja sin factura.

**Regla aprobada:** al confirmar ese cambio, el POS registra solo un **movimiento entre cajas** por el monto de la NC interna aplicada a la factura fiscal, de la caja sin factura a la caja con factura (`traspaso`, `direction: 'a_fiscal'`, concepto `Cambio <n° de venta>: compra sin factura pasada a factura`), en la caja abierta del local donde se hace el cambio.

- Sin caja abierta → no se confirma (ya es así para toda venta).
- Si el monto de la NC es mayor que el efectivo sin factura de la caja del día, el movimiento se registra igual (la plata pudo haberse retirado otro día); en la etapa 2 ese movimiento va a Odoo como reclasificación Caja Interna → caja con factura del local, en el diario de la caja de origen.
- Solo cuando la compra original tenía factura **interna** y lo nuevo se confirma **con factura**; un cambio fiscal → fiscal o interno → interno no genera movimiento.
- Idempotente: un reintento de los pasos posteriores no duplica el movimiento (clave por pedido).

Tests a escribir (en `../Reportes/backend/test/posReturnsConfirm.test.mjs` o donde viva el paso): `cambio sin factura pagado con factura → traspaso a_fiscal por el monto de la NC interna aplicada`; `cambio fiscal → fiscal no genera traspaso`; `reintento no duplica el traspaso`.

## Fuera de esta etapa

- Cruce automático con la API de Mercado Pago y conciliación de las líneas "Cobro n°" (etapa 3).
- Pantallas Cajas del día, Aprobar caja y Pendientes (etapa 2; con esta variante el cierre solo manda gastos, retiro, faltante y movimientos entre cajas).
- Qué medio y diario usa transferencia (hoy Galicia, diario 7): se cambia desde Admin → Medios de pago si administración lo decide.
