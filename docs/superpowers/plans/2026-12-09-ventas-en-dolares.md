# Ventas en dólares (cobro en Efectivo USD) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que la caja cobre en dólares billete con la cotización blue del día, dé vuelto en pesos, registre el cobro en USD en las cajas de dólares de Odoo (factura en pesos) y cuente los dólares en el cierre.

**Architecture:** Un módulo nuevo `posFx.mjs` fija una cotización por día (cron 9:00 + respaldo en la primera venta) en Firestore y en Odoo. Los pagos siguen guardando `amount` en pesos (todo lo de hoy sigue igual); el pago `efectivo_usd` suma `usd` (dólares recibidos) y `change` (vuelto en pesos). La confirmación registra el cobro en USD en el diario 45/71 y el vuelto como pago saliente en pesos.

**Tech Stack:** Backend Node 22 ESM en `../Reportes/backend` (tests `node --test`, `npm test`), Firestore, Odoo 16 JSON-RPC (`odoo.mjs` `callKw`), node-cron. Front React/Vite en `client/`.

**Spec:** `docs/superpowers/specs/2026-12-09-ventas-en-dolares-design.md`

## Global Constraints

- Cotización: dólar **blue**, `rate = round2((compra + venta) / 2)` de `https://dolarapi.com/v1/dolares/blue`; **una por día**, fijada a las **9:00** hora `America/Argentina/Buenos_Aires`; nunca se reescribe en el día una ya fijada.
- Respaldo: si a las 9:00 no se fijó, la fija el primer pedido de cotización del día (cobro o confirmación). Sin cotización del día no se confirma una venta en dólares.
- En Odoo se factura **en pesos**, sin lista USD. Solo el cobro va en USD (`currency_id` 2 = USD).
- Diarios: Efectivo USD → **45 Caja Interna Dolar** si la venta es sin factura (`invoiceMode === 'internal'`), **71 Caja Mayorista Dolar** si es con factura. Ajuste `usdJournals: { internal: 45, fiscal: 71 }`.
- Medio de pago `efectivo_usd`, label "Efectivo USD", `currency: 'USD'`, `odooName: 'Efectivo'`, mismo `discountPct` que `efectivo`, `odooJournal: null` (el diario sale de `usdJournals`).
- Montos en USD a centavos (`round2`). Vuelto en **pesos enteros** (`Math.round`), solo cuando Efectivo USD es el **único** medio.
- Sin factura se cobra solo en efectivo: pesos o dólares (`efectivo`, `efectivo_usd`).
- Una venta en dólares no admite gift card ni cambio/devolución: error "Una venta en dólares no admite gift card ni cambio".
- Tolerancia de centavos en USD: un centavo de dólar en pesos, `round2(rate * 0.01)`.
- Textos de la pantalla y el ticket en español rioplatense, como el resto del POS. Ticket: "Cotización blue del 09/12: $ 1.665".
- Backend: no commitear en `main` directo; rama `feat/ventas-dolares` en `../Reportes` y en `punto-venta-altorancho`. Merge/push/deploy solo con OK de Joaquín. El front lo sube Joaquín (dist).

## Review Focus

1. Cotización ausente (dolarapi caída a las 9:00 y al cobrar): la caja ve "No hay cotización del dólar de hoy" y no puede confirmar; nada se rompe en ventas en pesos. → test en Task 2 y Task 4.
2. El usuario de Odoo sin permiso para `res.currency.rate` (hoy pasa): la cotización se guarda igual en Firestore, el error queda en `pos_fx/<fecha>.odooError`, y al registrar el cobro en USD se avisa en el pedido en vez de cobrar con una cotización vieja. → test en Task 3 y Task 6.
3. Pago dividido con USD que no cierra exacto en pesos por centavos (USD 18,02 × 1.665 = 30.003,30): se acepta dentro de la tolerancia y el pago USD absorbe la diferencia. → test en Task 5.
4. Reintento de la confirmación (falló Odoo a mitad): no se registra dos veces el cobro USD ni el vuelto (`odooPayments` con claves `efectivo_usd:` y `vuelto`). → test en Task 6.
5. Cierre con dólares de una venta anulada: no cuentan en los dólares esperados (igual que los pesos). → test en Task 7.

---

### Task 1: Prueba técnica en Odoo (la corre el controlador, no un subagente)

Bloqueada hasta que administración le dé al usuario de Odoo del POS el grupo **Contabilidad / Administrador de facturación** y agregue la línea de cobro **"POS directo"** (entrante y saliente, contra la cuenta de la caja) en los diarios 45 y 71. Necesita el OK de Joaquín en el momento de correrla (crea factura y NC en ARCA).

- [ ] **Step 1:** Correr `C:/Users/Usuario/AppData/Local/Temp/claude/s/592197914817/scratchpad/spikeUsd.mjs` (ya escrito: cotización del día con `inverse_company_rate`, factura B $ 50.000 de ARTVARIOS al partner 87827, cobro USD 40 en diario 71 con el asistente `account.payment.register` y `currency_id: 2`, vuelto $ 16.600 saliente desde Caja Belgrano 67 línea 153, conciliación con `account.move.line.reconcile`). Cambiar `RATE` a la cotización del día.
- [ ] **Step 2:** Probar además, sobre otra factura de $ 50.000, el caso de centavos: USD 30,03 (= $ 49.999,95) con `payment_difference_handling: 'reconcile'`, `writeoff_account_id` 140 (4.2.1.01.020 Diferencias de cambio), `writeoff_label: 'Diferencia de cambio USD'`. Esperado: factura `paid`.
- [ ] **Step 3:** Revertir todo: NC (diario 65), cancelar cobros, conciliar factura con NC (como `odooPays.mjs`). La cotización del día queda.
- [ ] **Step 4:** Anotar en el ledger como `Ruling:` lo que confirmó la prueba para Task 6: (a) si el cobro USD con línea "POS directo" queda conciliado contra la caja, (b) si el vuelto concilia contra el excedente, (c) cómo quedó el resto de centavos del vuelto redondeado. Si algo difiere de lo que asume Task 6, corregir Task 6 antes de despacharla.

### Task 2: Cotización del día (`posFx.mjs`)

**Files:**
- Create: `../Reportes/backend/posFx.mjs`
- Create: `../Reportes/backend/test/posFx.test.mjs`
- Modify: `../Reportes/backend/index.mjs` (cron junto a los otros `cron.schedule`, ~línea 604)
- Modify: `../Reportes/backend/posRoutes.mjs` (ruta nueva junto a `/config`)

**Interfaces:**
- Produces:
  - `fxRateOf({ compra, venta }) -> number` (tira `'Cotización inválida'` si alguno no es número > 0)
  - `fetchBlue(fetchImpl = fetch) -> Promise<{ compra, venta, fetchedAt: Date }>` (timeout 10 s con `AbortSignal.timeout`)
  - `fxDateOf(now = Date.now()) -> 'YYYY-MM-DD'` en hora Argentina (UTC−3, como `todayArg`)
  - `ensureDailyRate({ date = fxDateOf(), db = getDb(), fetchImpl, writeOdooRate } = {}) -> Promise<{ date, rate, compra, venta, source: 'blue', fetchedAt, odooRateId?, odooError? }>`: lee `pos_fx/<date>`; si existe lo devuelve sin tocar nada; si no, trae el blue, lo crea con `ref.create()` (si otro lo creó antes, devuelve el ya creado) y después llama `writeOdooRate(date, rate)` (Task 3) y guarda `odooRateId` u `odooError` (nunca tira por Odoo).
  - `getDailyRate(date = fxDateOf(), db) -> Promise<object|null>` solo lectura.
  - Ruta `GET /pos/fx/today` (auth de caja) → `ensureDailyRate()`; si dolarapi falla, 503 con `{ error: 'No hay cotización del dólar de hoy: probá de nuevo en un rato' }`.
  - Cron `'0 9 * * *'` con `{ timezone: 'America/Argentina/Buenos_Aires' }` → `ensureDailyRate()` con `.catch` que loguea `[fx]`.

- [ ] **Step 1: Tests que fallan** en `test/posFx.test.mjs`:
  - `fxRateOf({ compra: 1655, venta: 1675 })` → `1665`; `fxRateOf({ compra: 1655.5, venta: 1675 })` → `1665.25`; `fxRateOf({ compra: 0, venta: 1675 })` tira `/Cotización inválida/`.
  - `fxDateOf(Date.parse('2026-12-10T02:30:00Z'))` → `'2026-12-09'`.
  - `ensureDailyRate` con db falso vacío y `fetchImpl` que devuelve `{ compra: 1655, venta: 1675 }` → guarda y devuelve `rate: 1665, source: 'blue'`, y `writeOdooRate` recibe `('2026-12-09', 1665)`.
  - Con `pos_fx/2026-12-09` ya guardado (`rate: 1600`) → devuelve 1600 y **no** llama a `fetchImpl` ni a `writeOdooRate`.
  - `writeOdooRate` que tira `'No puedes crear informes'` → la cotización se guarda igual, con `odooError` que contiene ese texto.
  - `fetchImpl` que tira → `ensureDailyRate` tira `/No hay cotización del dólar de hoy/` y no guarda nada.
- [ ] **Step 2:** `cd ../Reportes/backend && node --test test/posFx.test.mjs` → FAIL (módulo no existe).
- [ ] **Step 3:** Implementar `posFx.mjs` (colección `pos_fx`, doc id = fecha), la ruta y el cron.
- [ ] **Step 4:** `node --test test/posFx.test.mjs` → PASS; `npm test` → `# fail 0`.
- [ ] **Step 5:** Commit `feat(fx): cotización blue del día a las 9:00 (Firestore + ruta)`.

### Task 3: Cotización en Odoo

**Files:**
- Modify: `../Reportes/backend/posOdoo.mjs`
- Test: `../Reportes/backend/test/posOdoo.test.mjs` (o el archivo de tests de posOdoo que ya exista)

**Interfaces:**
- Consumes: nada.
- Produces:
  - `USD_CURRENCY_ID = 2`
  - `readOdooUsdRate(date, read = callKwReadWithRetry) -> Promise<number|null>`: `res.currency.rate` `search_read` con `[['currency_id','=',2],['name','=',date],['company_id','=',1]]`, devuelve `inverse_company_rate` o `null`.
  - `writeOdooUsdRate(date, rate, { read, write } = {}) -> Promise<number>` (id): si ya hay una del día igual a `rate` (diferencia < 0,005) devuelve su id; si hay una distinta tira `Odoo ya tiene otra cotización USD para <date>: <valor>` (nunca la pisa); si no hay, `create` con `{ currency_id: 2, name: date, company_id: 1, inverse_company_rate: rate }`.
  - `posFx.ensureDailyRate` usa `writeOdooUsdRate` como `writeOdooRate` por defecto.

- [ ] **Step 1: Tests que fallan:** sin cotización → `create` con esos valores exactos y devuelve el id; con una igual (1665) → no crea; con una distinta (1600) → tira `/ya tiene otra cotización USD/`; `readOdooUsdRate` sin resultados → `null`.
- [ ] **Step 2:** correr → FAIL.
- [ ] **Step 3:** implementar con `read`/`write` inyectables (mismo patrón que `findDirectPaymentMethodLineId`).
- [ ] **Step 4:** `npm test` → `# fail 0`.
- [ ] **Step 5:** Commit `feat(fx): escribe la cotización del día en Odoo sin pisar la existente`.

### Task 4: Medio de pago Efectivo USD y ajustes

**Files:**
- Modify: `../Reportes/backend/posConfig.mjs` (`DEFAULT_PAYMENT_METHODS`, `validatePaymentMethod`, `DEFAULT_SETTINGS`, `withSettingsDefaults`, `paymentJournalId`)
- Modify: `../Reportes/backend/posOrders.mjs` (`NO_INVOICE_METHODS`)
- Create: `../Reportes/backend/scripts/seedEfectivoUsd.mjs`
- Test: `test/posConfig.test.mjs`, `test/posOrders.test.mjs`

**Interfaces:**
- Produces:
  - `USD_METHOD_ID = 'efectivo_usd'` (exportado de `posConfig.mjs`)
  - `isUsdMethod(method) -> boolean` (`method?.currency === 'USD'`)
  - `settings.usdJournals = { internal: 45, fiscal: 71 }` por defecto (validado: ids enteros > 0)
  - `usdJournalId(order, settings) -> number` (`invoiceMode === 'internal'` → `internal`, si no `fiscal`)
  - `validatePaymentMethod` acepta `currency` `undefined | 'ARS' | 'USD'` (otro valor: `'Moneda inválida'`).
  - `NO_INVOICE_METHODS = ['efectivo', 'efectivo_usd']`

- [ ] **Step 1: Tests que fallan:** `withSettingsDefaults({}).usdJournals` → `{ internal: 45, fiscal: 71 }`; `validatePaymentMethod({ ...efectivoUsd, currency: 'EUR' })` incluye `'Moneda inválida'`; `noInvoicePaymentError([{ methodId: 'efectivo_usd' }], false)` → `null`; `usdJournalId({ invoiceMode: 'internal' }, s)` → 45 y `({ invoiceMode: 'fiscal' }, s)` → 71.
- [ ] **Step 2:** correr → FAIL.
- [ ] **Step 3:** implementar. El script de seed crea `pos_payment_methods/efectivo_usd` con `{ label: 'Efectivo USD', currency: 'USD', discountPct: <el de efectivo guardado>, odooName: 'Efectivo', odooJournal: null, details: [], order: 2, active: false }` si no existe (queda inactivo hasta el deploy; se activa en Task 9).
- [ ] **Step 4:** `npm test` → `# fail 0`.
- [ ] **Step 5:** Commit `feat(caja): medio Efectivo USD y diarios de dólares en ajustes`.

### Task 5: Cobro en dólares (validación, vuelto y totales)

**Files:**
- Modify: `../Reportes/backend/posFx.mjs` (lógica pura del cobro)
- Modify: `../Reportes/backend/posOrders.mjs` (`validatePayments`, `claimPricing`, `claimOrderForConfirm`, guardado de pagos del pedido)
- Test: `test/posFx.test.mjs`, `test/posOrders.test.mjs`

**Interfaces:**
- Consumes: `ensureDailyRate` (Task 2), `isUsdMethod`, `USD_METHOD_ID` (Task 4).
- Produces:
  - `validatePayments` acepta en `efectivo_usd` el campo `usd` (número > 0, `round2`), obligatorio aunque sea el único pago; en ese medio `amount` lo calcula el servidor.
  - `settleUsdPayments(payments, { rate, due }) -> payments`: devuelve los pagos con, en el de USD, `amount` (pesos aplicados), `usd`, `change` (pesos enteros) y `rate`. Reglas:
    - `pesos = round2(usd * rate)`, `tol = round2(rate * 0.01)`.
    - **Único medio:** si `pesos < due - tol` tira `Faltan US$ <round2((due - pesos) / rate) redondeado hacia arriba al centavo>`; si no, `amount = due`, `change = pesos > due ? Math.round(pesos - due) : 0`.
    - **Pago dividido:** `others = suma de amount de los demás`; `|pesos + others - due| <= tol` → `amount = round2(due - others)`, `change = 0`; si no, tira el error de hoy de `assertPaymentsMatchTotal` (los pagos suman X y el total es Y). Con más de un medio no hay vuelto.
  - `claimOrderForConfirm`: si algún pago es `efectivo_usd` → obtiene `fx = await ensureDailyRate()` **antes** de la transacción (si tira, error `No hay cotización del dólar de hoy: no se puede confirmar una venta en dólares`), rechaza gift cards o `returnLines` con `Una venta en dólares no admite gift card ni cambio`, aplica `settleUsdPayments` y guarda `fx: { rate, compra, venta, source, date }` en el pedido.

- [ ] **Step 1: Tests que fallan** (rate 1665, due 50000):
  - único, `usd: 40` → `amount 50000, change 16600, usd 40`.
  - único, `usd: 30.03` (= 49999,95) → `amount 50000, change 0`.
  - único, `usd: 30` (= 49950) → tira `/Faltan US\$ 0,03/`.
  - dividido, `usd: 18.02` + crédito `amount: 20000` → USD `amount 30000, change 0`.
  - dividido, `usd: 10` + crédito `20000` → tira `/Los pagos suman/`.
  - pedido con `giftCards` y pago `efectivo_usd` → `/no admite gift card ni cambio/`.
  - `ensureDailyRate` que tira → `claimOrderForConfirm` tira `/No hay cotización del dólar de hoy/`; un pedido solo en pesos confirma sin llamar a `ensureDailyRate`.
  - descuento: `efectivo_usd` con `discountPct` 25 da el mismo total que `efectivo` (usa `computeTotals` como hoy).
- [ ] **Step 2:** correr → FAIL.
- [ ] **Step 3:** implementar. `paymentsOf` de `posCash.mjs` y `assertPaymentsMatchTotal` siguen usando `amount` en pesos: no cambian.
- [ ] **Step 4:** `npm test` → `# fail 0`.
- [ ] **Step 5:** Commit `feat(caja): cobro en dólares con cotización del día y vuelto en pesos`.

### Task 6: Cobro USD y vuelto en Odoo

**Files:**
- Modify: `../Reportes/backend/posOdoo.mjs` (`registerInvoicePayment`, nueva `registerChangePayment`)
- Modify: `../Reportes/backend/posConfirm.mjs` (`planInvoicePayments`, `payInvoiceStep`, `defaultDeps`)
- Test: `test/posConfirm.test.mjs`

**Interfaces:**
- Consumes: `usdJournalId`, `isUsdMethod` (Task 4); `readOdooUsdRate`, `writeOdooUsdRate` (Task 3); pago con `usd`, `change`, `rate` y `order.fx` (Task 5).
- Produces:
  - `registerInvoicePayment(invoiceId, { journalId, amount, date, memo, paymentMethodLineId, currencyId = null, writeoff = null })`: con `currencyId` pasa `currency_id` al asistente; con `writeoff = { accountId, label }` pasa `payment_difference_handling: 'reconcile'`, `writeoff_account_id`, `writeoff_label`; sin él, `'open'`.
  - `registerChangePayment({ partnerId, journalId, amount, date, memo, paymentMethodLineId, invoiceId }) -> paymentId`: pago saliente de cliente en pesos, publicado, y concilia su línea de deudores con la línea de deudores sin conciliar del cobro USD de esa factura.
  - `planInvoicePayments`: el pago `efectivo_usd` sale con `{ key: 'efectivo_usd:', journalId: usdJournalId(order, settings), currencyId: 2, amount: usd, pesos: amount, change }` (ahora recibe `settings`).
  - `payInvoiceStep` para el pago USD:
    1. `readOdooUsdRate(order.fx.date)`; si es `null`, intenta `writeOdooUsdRate`; si no coincide con `order.fx.rate` (o falla) → aviso `Efectivo USD: la cotización de Odoo del <fecha> no es la de la venta (<rate>): registrá el cobro en dólares a mano` y no registra ese pago.
    2. Registra USD `amount: usd` con `currencyId: 2`; si `change === 0` y queda un residuo de la factura ≤ `round2(rate * 0.01)`, con `writeoff: { accountId: 140, label: 'Diferencia de cambio USD' }`.
    3. Si `change > 0`: `registerChangePayment` desde la caja de pesos del modo (`locale.internalCashJournalId` si es interna, `locale.cashJournalId` si no) con la línea directa saliente (`findDirectPaymentMethodLineId(journalId, 'outbound')`), memo `<número> · Vuelto en pesos`; guarda `odooPayments.vuelto`.
    4. Claves en `odooPayments` (`efectivo_usd:` y `vuelto`) para que un reintento no repita nada.
  - Cuenta de la diferencia de centavos: ajuste nuevo `settings.fxWriteoffAccountCode = '4.2.1.01.020'` (Diferencias de cambio), resuelto a id con `findAccountIdsByCode` como en el cierre de caja.
  - Ajustar lo anterior según el `Ruling:` de Task 1.

- [ ] **Step 1: Tests que fallan** con `deps` falsos:
  - venta con factura, USD 40, change 16600, rate 1665 y Odoo con 1665 → `registerInvoicePayment` con `{ journalId: 71, currencyId: 2, amount: 40 }` y `registerChangePayment` con `{ journalId: <cashJournalId del local>, amount: 16600 }`.
  - venta interna → diario 45 y vuelto desde `internalCashJournalId`.
  - Odoo con 1600 → ningún cobro USD, aviso que contiene `registrá el cobro en dólares a mano`.
  - reintento con `odooPayments` que ya tiene `efectivo_usd:` y `vuelto` → no llama a nada.
  - USD 30,03 único (residuo 0,05) → `writeoff` con la cuenta de diferencias de cambio.
  - pago dividido USD + crédito → el crédito sigue como hoy (diario 35, pesos).
- [ ] **Step 2:** correr → FAIL.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** `npm test` → `# fail 0`.
- [ ] **Step 5:** Commit `feat(caja): cobro en dólares en las cajas USD de Odoo y vuelto en pesos`.

### Task 7: Cierre de caja con dólares

**Files:**
- Modify: `../Reportes/backend/posCash.mjs` (`computeCashSummary`, `closeCashSession`)
- Modify: `../Reportes/backend/posRoutes.mjs` (`/cash/close` pasa `countedUsdByBox`)
- Test: `test/posCash.test.mjs`

**Interfaces:**
- Consumes: pagos con `usd`, `change` (Task 5).
- Produces:
  - `computeCashSummary(orders, { ..., countedUsdByBox = null })` devuelve además `usdByBox: { fiscal: { expected, counted, difference }, internal: {...} }`: `expected` = suma de `usd` de los pagos `efectivo_usd` de ventas confirmadas, por caja (`invoiceMode === 'internal'` → internal). Los dólares no tienen fondo ni pasan de un día a otro (los manda todos a administración).
  - El vuelto (`change`) resta de los pesos de la caja de la venta (`cashByBox[box] -= change`) y el pago USD **no** suma a los pesos (`CASH_METHOD_ID` sigue siendo `'efectivo'`).
  - `closeCashSession({ ..., countedUsdByBox = null })` valida con `cleanBoxAmounts(countedUsdByBox, 'Dólares contados')` y lo guarda.
  - La aprobación del cierre (`posCashClose.mjs`) no cambia: los dólares ya están en Odoo.

- [ ] **Step 1: Tests que fallan:** una venta con factura USD 40 / change 16600 y una interna USD 20 → `usdByBox.fiscal.expected 40`, `usdByBox.internal.expected 20`, `byBox.fiscal.expected` baja 16600; con `countedUsdByBox { fiscal: 39, internal: 20 }` → `difference -1` y `0`; una venta anulada con USD no suma.
- [ ] **Step 2:** correr → FAIL.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** `npm test` → `# fail 0`.
- [ ] **Step 5:** Commit `feat(caja): dólares esperados y contados en el cierre`.

### Task 8: Front (cobro, ticket y cierre)

**Files:**
- Modify: `client/src/lib/api.js` (`getFxToday()` → `GET /pos/fx/today`)
- Modify: `client/src/pages/caja/PaymentBox.jsx`
- Modify: `client/src/lib/printing.js`
- Modify: `client/src/pages/caja/CashDayView.jsx`

**Interfaces:**
- Consumes: medio con `currency: 'USD'` en `/config`; `GET /pos/fx/today` (Task 2); pedido con `fx` y pago con `usd`, `change` (Task 5); `summary.usdByBox` y `countedUsdByBox` (Task 7).
- Produces (UI):
  - Al elegir un medio con `currency === 'USD'` se pide la cotización; si falla, se ve "No hay cotización del dólar de hoy" y el medio queda sin poder confirmarse.
  - Con USD como único medio: arriba "Total: US$ 30,03 · Cotización blue del 09/12: $ 1.665"; input "Recibido (US$)"; debajo "Vuelto: $ 16.600 (US$ 9,97)" cuando corresponde. El pago se manda `{ methodId: 'efectivo_usd', usd }`.
  - En pago dividido, la fila USD pide el monto en US$ y muestra al lado su equivalente en pesos; "Completar" en esa fila pone `round2(resto / rate)`.
  - `CASH_ONLY_METHOD` pasa a la lista `['efectivo', 'efectivo_usd']`.
  - Ticket: la fila del pago USD dice `Efectivo USD  US$ 40` y abajo `Cotización blue del 09/12: $ 1.665` y `Vuelto  $ 16.600`.
  - Cierre: por caja, "Dólares que tiene que haber: US$ 40" con input "Dólares contados (US$)" y la diferencia; se manda `countedUsdByBox`.

- [ ] **Step 1:** implementar.
- [ ] **Step 2:** `cd client && npm run build` → sin errores (si Dropbox bloquea el primer build, reintentar). `grep` en `dist/assets` que esté "Cotización blue".
- [ ] **Step 3:** Commit `feat(caja): cobro en dólares, vuelto y conteo de dólares en pantalla`.

### Task 9: Puesta en marcha (controlador, con OK de Joaquín)

- [ ] **Step 1:** Merge de `feat/ventas-dolares` en `main` de `../Reportes` y push (Railway deploya); verificar con `railway deployment list` → `SUCCESS`.
- [ ] **Step 2:** `node --env-file=.env scripts/seedEfectivoUsd.mjs`; activar el medio (`active: true`) cuando Joaquín lo pida.
- [ ] **Step 3:** `GET /pos/fx/today` devuelve la cotización del día y `odooError` vacío.
- [ ] **Step 4:** Build del front con la URL de producción; Joaquín sube `client/dist`.
- [ ] **Step 5:** Venta chica de prueba en dólares con Joaquín (con y sin factura), revisar en Odoo y revertir como las pruebas anteriores.
