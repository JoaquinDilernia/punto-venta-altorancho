# Cobros etapa 3: cruce con Mercado Pago y conciliación automática — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que cada cobro de Mercado Pago de una venta del POS quede ligado a su pago de Mercado Pago (verificado en el acto o por una tarea cada 15 min) y que su línea `Cobro <id>` del extracto se concilie sola en Odoo; administración ve solo lo dudoso.

**Architecture:** Un cliente de la API de Mercado Pago (`posMp.mjs`) y un cruce puro (`posMpMatch.mjs`) deciden el estado de cada cobro; el estado vive en la orden de Firestore (`order.mp[key]`, `order.mpOpen`). La caja lo consulta al cargar y al confirmar; una tarea (`posMpJob.mjs`, cron cada 15 min) re-busca pendientes, pone/saca la nota en los remitos y concilia en Odoo (`posMpOdoo.mjs`) contra el extracto que importa Nancy. Pantalla de admin "Mercado Pago" para lo dudoso.

**Tech Stack:** Backend Node ESM en `../Reportes/backend` (tests `node --test`, Odoo por `defaultOdoo`/deps inyectables, Firestore), front React + Vite en `client/`.

**Spec:** `docs/superpowers/specs/2026-12-15-cobros-etapa-3-mercado-pago-design.md`

## Global Constraints

- Ramas `feat/cobros-etapa3` en `../Reportes` y en este repo, desde `main`. Reportes `main` = deploy en Railway: mergear recién en la puesta en marcha (Task 9).
- Nunca escribir en el Odoo de producción desde tests; todo test usa `deps`/`odoo` falsos como `test/posConfirm.test.mjs`. La prueba técnica (Task 6) escribe en producción **solo** con permiso explícito de Joaquín en el momento.
- `MP_ACCESS_TOKEN`: está en Railway; local solo por variable de entorno que da Joaquín. Nunca commitearlo ni imprimirlo.
- Solo pagos de Mercado Pago `status = approved`. Diario de Mercado Pago en Odoo: **35**; cuenta 307 *1.1.1.02.015 Mercado Pago*; Recibos pendientes 301; Ajuste por redondeo 141 (*4.2.1.01.030*).
- Línea de extracto: `account.bank.statement.line` del diario 35 con `payment_ref = "Cobro <paymentId>"`. El POS nunca crea líneas de extracto ni movimientos en 307 fuera de la conciliación.
- Store ids de posnet: Las Lomas 47430197, Belgrano 72892788, Alcorta 83180306 (se guardan en el local: `mpStoreId`).
- Plazo de transferencia: 3 días hábiles (lunes a viernes) desde la venta. Tarea cada 15 minutos.
- Tolerancia para conciliar: |monto MP − cobro en Odoo| ≤ $1; la diferencia (≥ $0,01) a 141. Más de $1 → `dudoso`.
- Texto de remito: `TRANSFERENCIA PENDIENTE – NO ENTREGAR`.
- Estados de `order.mp[key].status`: `verificado` | `pendiente` | `dudoso` | `no_encontrado` | `conciliado` | `devuelto` | `resuelto`.
- Textos en castellano rioplatense; ningún error de Mercado Pago u Odoo frena una venta (se registra y se reintenta).

## Review Focus

- La API de Mercado Pago tarda o devuelve 5xx al verificar en la caja → la caja muestra "No pudimos consultar Mercado Pago" y deja confirmar como pendiente (Task 4).
- La línea `Cobro <id>` ya fue conciliada a mano por administración → el POS la marca `conciliado` sin escribir nada (Task 7).
- Un mismo pago de Mercado Pago candidato de dos ventas (mismo monto y CUIT, dos ventas seguidas) → el primero que lo liga lo usa; el otro no lo ve como candidato (Task 2 y 5).
- Venta anulada después de confirmar con transferencia pendiente → sale del cruce (`mpOpen = false`), su nota de remito no se toca más y su línea `Cobro` no se concilia (Task 5).
- Cliente con DNI (8 dígitos) que paga desde su CUIL → coincide (DNI contenido en el CUIL) (Task 2).

---

### Task 1: Cliente de la API de Mercado Pago

**Files:**
- Create: `../Reportes/backend/posMp.mjs`
- Create: `../Reportes/backend/scripts/mpSample.mjs` (solo lectura: imprime 20 pagos normalizados de las últimas 24 h, sin datos sensibles más allá de monto/hora/doc enmascarado)
- Test: `../Reportes/backend/test/posMp.test.mjs`

**Interfaces:**
- Produces:
  - `normalizeMpPayment(raw) -> { id: string, amount: number, status: string, createdAt: string (ISO), kind: 'posnet' | 'transfer' | 'other', storeId: string | null, payerDoc: string | null }` (puro).
  - `createMpClient({ token = process.env.MP_ACCESS_TOKEN, fetchImpl = fetch }) -> { getPayment(id) -> normalized | null, searchPayments({ from: Date, to: Date }) -> normalized[] }`.

- [ ] **Step 1: Mirar datos reales.** Con `MP_ACCESS_TOKEN` que da Joaquín en la terminal: `node scripts/mpSample.mjs` (una primera versión del script que imprime el JSON crudo de 3 pagos `account_fund` y 3 `POINT`, sin guardar nada). Anotar en el test los campos reales de: CUIT/CUIL del pagador en transferencias (probar `payer.identification.number` y `point_of_interaction.transaction_data.bank_info.payer`), `store_id`, `operation_type`, `point_of_interaction.type`. Las fixtures del test salen de ahí (con números cambiados).
- [ ] **Step 2: Tests que fallan** en `test/posMp.test.mjs`:
  - `normalizeMpPayment: transferencia account_fund → kind transfer y payerDoc solo dígitos`
  - `normalizeMpPayment: posnet POINT o INSTORE → kind posnet con storeId como string`
  - `normalizeMpPayment: otro tipo (web) → kind other`
  - `getPayment: 404 → null; otro error → tira con el status`
  - `searchPayments: pagina de a 50 con offset hasta que vuelve menos de 50; arma begin_date/end_date ISO` (fetch falso que registra las URLs).
- [ ] **Step 3: Correr** `node --test test/posMp.test.mjs` → FAIL (módulo no existe).
- [ ] **Step 4: Implementar** `posMp.mjs`. Endpoints: `GET https://api.mercadopago.com/v1/payments/{id}` y `/v1/payments/search?sort=date_created&criteria=desc&range=date_created&begin_date=..&end_date=..&limit=50&offset=N` con `Authorization: Bearer`. Timeout de 10 s por pedido (`AbortSignal.timeout(10000)`).
- [ ] **Step 5: Correr** → PASS. Dejar `mpSample.mjs` imprimiendo normalizados.
- [ ] **Step 6: Commit** `feat(mp): cliente de solo lectura de la API de Mercado Pago`.

### Task 2: Cruce puro

**Files:**
- Create: `../Reportes/backend/posMpMatch.mjs`
- Test: `../Reportes/backend/test/posMpMatch.test.mjs`

**Interfaces:**
- Consumes: pagos normalizados de Task 1.
- Produces:
  - `docMatches(customerDoc: string, payerDoc: string | null) -> boolean` — iguales, o DNI de 7-8 dígitos igual a los dígitos 3 a 10 de un CUIT/CUIL de 11.
  - `matchPosnet({ amount, operationNumber, storeId, confirmedAt: Date }, mpPayments, usedIds: Set<string>) -> { status: 'verificado' | 'dudoso' | 'pendiente', paymentId?: string, candidates?: string[] }`
  - `matchTransfer({ amount, customerDoc, operationNumber, soldAt: Date }, mpPayments, usedIds) -> mismo tipo`
  - `businessDeadline(from: Date, days = 3) -> Date` (suma días lunes a viernes, misma hora).
  - `MATCH_WINDOW = { posnetMinutes: 60, transferBeforeMinutes: 120 }` (decisión del plan: posnet ±60 min de la confirmación; transferencia desde 2 h antes de la venta hasta ahora).

- [ ] **Step 1: Tests que fallan:**
  - `docMatches: CUIT igual; DNI dentro del CUIL; DNI distinto; payer null → false`
  - `matchPosnet: n° de operación de un pago del store y monto → verificado con ese id` (aunque haya otro igual sin número)
  - `matchPosnet: n° que no existe o de otro store → cae a candidatos; uno solo → verificado; dos → dudoso con los dos; ninguno → pendiente`
  - `matchPosnet: fuera de ±60 min no es candidato; pagos usados no son candidatos`
  - `matchTransfer: uno por CUIT y monto → verificado`
  - `matchTransfer: dos por CUIT y monto → dudoso`
  - `matchTransfer: ninguno por CUIT pero uno solo con el monto de otro pagador o sin pagador → dudoso con ese candidato; dos así → pendiente`
  - `matchTransfer: n° de operación = id de una transferencia aprobada con ese monto → verificado aunque el CUIT no coincida`
  - `matchTransfer: monto distinto en $0,01 no es candidato` (monto exacto a centavos)
  - `businessDeadline: viernes 18:00 + 3 → miércoles 18:00; sábado + 3 → miércoles`
- [ ] **Step 2: Correr** → FAIL.
- [ ] **Step 3: Implementar** (puro, sin I/O). Montos comparados en centavos enteros.
- [ ] **Step 4: Correr** → PASS.
- [ ] **Step 5: Commit** `feat(mp): cruce de cobros del POS con pagos de Mercado Pago`.

### Task 3: Varias transferencias por venta, n° opcional y id del cobro en Odoo

**Files:**
- Modify: `../Reportes/backend/posOrders.mjs` (`validatePayments`, ~l. 87)
- Modify: `../Reportes/backend/posConfirm.mjs` (`planInvoicePayments` ~l. 472, `paymentMemo` ~l. 499, `payInvoiceStep` ~l. 602)
- Modify: `../Reportes/backend/posOdoo.mjs` (`registerInvoicePayment` ~l. 395)
- Modify: `../Reportes/backend/posConfig.mjs` (medio `transferencia`: `operation: 'optional'`)
- Modify: `client/src/pages/caja/PaymentBox.jsx`
- Test: `../Reportes/backend/test/posOrders.test.mjs`, `test/posConfirm.test.mjs`, `test/posOdoo.test.mjs`

**Interfaces:**
- Produces:
  - Clave de cada cobro (sin función nueva): la es la de `planInvoicePayments`: `${methodId}:${detailId ?? ''}` y, solo para transferencia, `transferencia:#<n>` (n = 1, 2… en el orden de `order.payments`). La usan Tasks 4, 5 y 7 para `order.mp[key]` y `order.odooPayments[key]`.
  - Memo: `BL-0019 · Transferencia` y con varias `BL-0019 · Transferencia 2` (más ` · op <n>` si hay número). Único por venta.
  - `registerInvoicePayment(...) -> Promise<number | null>`: id del `account.payment` creado (busca `account.payment` del diario con `ref = memo` después de `action_create_payments`).
  - `odooPayments[key] = { journalId, amount, paymentId }`.

- [ ] **Step 1: Tests que fallan:**
  - `validatePayments: dos transferencias con montos → válidas; dos débitos → sigue el error "está repetido"`
  - `planInvoicePayments: dos transferencias → claves transferencia:#1 y transferencia:#2 con su monto y diario 35`
  - `payInvoiceStep: guarda paymentId de cada cobro y usa memos distintos para cada transferencia`
  - `registerInvoicePayment: devuelve el id del pago encontrado por memo` (odoo falso)
  - `validatePayments: transferencia sin n° de operación → válida (operation optional)`
- [ ] **Step 2: Correr** → FAIL.
- [ ] **Step 3: Implementar.** En `posConfig.mjs` el default de transferencia pasa a `operation: 'optional'`; el documento guardado en Firestore (`pos_payment_methods/transferencia`) hoy no tiene `operation`: verificar en `getPaymentMethods` que el default se aplique a lo guardado (igual que `withMethodDefaults` con `odooJournal`) y, si no, agregarlo ahí. `paymentsOf` (posCash.mjs) ya conserva el orden.
- [ ] **Step 4: Front:** en `PaymentBox.jsx` el selector de medio de una fila nueva permite repetir "Transferencia" (los demás no); el n° de operación de transferencia deja de ser obligatorio (sale de `opOf`).
- [ ] **Step 5: Correr** backend `node --test test/**/*.test.mjs` (solo fallan las 30 de entorno sin Firebase) y `npx vite build` en `client/`.
- [ ] **Step 6: Commit** en cada repo `feat(cobros): varias transferencias por venta e id del cobro en Odoo`.

### Task 4: Verificación en la caja y regla de entrega

**Files:**
- Create: `../Reportes/backend/posMpService.mjs`
- Modify: `../Reportes/backend/posRoutes.mjs` (rutas de caja), `../Reportes/backend/posOrders.mjs` (`claimOrderForConfirm` ~l. 740), `../Reportes/backend/posConfig.mjs` (local: `mpStoreId`; defaults de LL/BL/AL)
- Modify: `client/src/pages/caja/OrderDetail.jsx`, `client/src/pages/caja/PaymentBox.jsx`
- Test: `../Reportes/backend/test/posMpService.test.mjs`, `test/posOrders.test.mjs`

**Interfaces:**
- Consumes: `createMpClient` (Task 1), `matchPosnet`/`matchTransfer`/`businessDeadline` (Task 2), claves de Task 3.
- Produces:
  - `isMpPayment(method) -> boolean` (diario 35: débito, crédito, transferencia).
  - `checkOrderMp(order, { mp, locale, methodsById, usedIds, now }) -> { [key]: { status, paymentId?, candidates?, checkedAt, deadline? } }` (no guarda).
  - `loadUsedMpIds(db) -> Set<string>`: ids ya ligados en otras órdenes (colección `pos_mp_links`, doc id = paymentId, `{ orderId, key }`), que se escribe al ligar.
  - Ruta `POST /orders/:id/mp-check` (cajas) → guarda `order.mp` del borrador y devuelve el resultado.
  - `POST /orders/:id/confirm` acepta `{ acceptPendingTransfer: boolean }`.
  - En la orden confirmada: `order.mp`, `order.mpOpen = true` si algún cobro MP no está `conciliado`/`resuelto`.

- [ ] **Step 1: Tests que fallan:**
  - `checkOrderMp: transferencia encontrada → verificado; no encontrada → pendiente con deadline a 3 días hábiles`
  - `checkOrderMp: Mercado Pago falla → pendiente con error "No pudimos consultar Mercado Pago" y no tira`
  - `claimOrderForConfirm: transferencia no verificada sin acceptPendingTransfer → error "La transferencia todavía no está acreditada en Mercado Pago"`
  - `claimOrderForConfirm: transferencia pendiente con una línea "Se lo lleva ahora" → error "Con la transferencia sin acreditar no se puede entregar en el acto: elegí retiro otro día o envío"`
  - `claimOrderForConfirm: con acceptPendingTransfer y sin entrega en el acto → confirma con order.mpOpen = true`
- [ ] **Step 2: Correr** → FAIL.
- [ ] **Step 3: Implementar** `posMpService.mjs` y los cambios. La verificación al confirmar vuelve a correr `checkOrderMp` (no confía en lo que mandó el front). Ligar un pago escribe `pos_mp_links/{paymentId}` en la misma transacción de la confirmación; si ya existe para otra orden, ese candidato se descarta.
- [ ] **Step 4: Front:** en la fila de transferencia, botón "Buscar en Mercado Pago" (llama a `mp-check`) y chip "Verificada" / "Pendiente de acreditación" / "Dudosa"; al confirmar con transferencia no verificada, diálogo "La transferencia todavía no aparece en Mercado Pago. ¿Confirmar igual como pendiente de acreditación? No se entrega hasta que se acredite." En la venta confirmada se ve el estado de cada cobro MP.
- [ ] **Step 5: Correr** tests y build.
- [ ] **Step 6: Commit** en cada repo `feat(cobros): verificación de transferencias en la caja`.

### Task 5: Tarea cada 15 min: re-buscar, vencer y avisar en remitos

**Files:**
- Create: `../Reportes/backend/posMpJob.mjs`
- Modify: `../Reportes/backend/posOdoo.mjs` (nota de remito), `../Reportes/backend/index.mjs` (cron junto a `dailyFxJob`, ~l. 627)
- Test: `../Reportes/backend/test/posMpJob.test.mjs`, `test/posOdoo.test.mjs`

**Interfaces:**
- Consumes: Tasks 1, 2, 4.
- Produces:
  - `runMpCycle(deps, now = new Date()) -> { checked: number, verified: number, expired: number, reconciled: number, errors: string[] }`; `deps = { listOpenOrders, saveOrderMp, mp, loadUsedMpIds, linkPayment, setPickingWarning, reconcile? }` (el paso de conciliar lo agrega Task 7).
  - `setPickingWarning(odooOrderNames: string[], on: boolean, odoo = defaultOdoo)`: en los `stock.picking` con `origin` en esos nombres y `state` no `done`/`cancel`, agrega o saca la línea `TRANSFERENCIA PENDIENTE – NO ENTREGAR` al principio de `note` (sin tocar el resto).
  - Cron: `cron.schedule('*/15 * * * *', () => runMpCycle(defaultMpDeps()).catch(...), { timezone: 'America/Argentina/Buenos_Aires' })`, solo si hay `MP_ACCESS_TOKEN`.

- [ ] **Step 1: Tests que fallan:**
  - `runMpCycle: pendiente que aparece → verificado, liga el pago y saca la nota del remito`
  - `runMpCycle: pendiente con deadline vencido → no_encontrado (la nota queda)`
  - `runMpCycle: venta anulada → mpOpen false y no toca nada más`
  - `runMpCycle: error de Mercado Pago en una orden → sigue con las otras y lo cuenta en errors`
  - `runMpCycle: posnet sin verificar el día siguiente → no_encontrado`
  - `setPickingWarning: agrega la línea una sola vez y la saca dejando el resto de la nota`
- [ ] **Step 2: Correr** → FAIL.
- [ ] **Step 3: Implementar.** `listOpenOrders` = órdenes con `mpOpen == true` (índice de un campo). Al confirmar con transferencia no verificada (Task 4) se llama `setPickingWarning(on: true)` como paso posterior que no tira.
- [ ] **Step 4: Correr** → PASS.
- [ ] **Step 5: Commit** `feat(mp): tarea que re-busca transferencias y avisa en los remitos`.

### Task 6: Prueba técnica — conciliar una línea del extracto por API (bloqueante para Task 7)

**Files:**
- Create: `../Reportes/backend/scripts/mpReconcileProbe.mjs` (`--dry-run` por defecto; escribe solo con `--write`)

**Interfaces:**
- Produces: el método que funciona en el Odoo 16 de producción, anotado en este plan antes de Task 7, como `reconcileStatementLine({ statementLineId, paymentId, writeoffAccountId? }, odoo) -> void`.

- [ ] **Step 1: Venta de prueba** (decisión 10 del diseño; se puede hacer ya, porque desde 2bca8aa la transferencia del POS va al diario 35): con Joaquín, una venta chica real en Belgrano pagada con transferencia suya al alias. Esperar a que Nancy importe el extracto y anotar el id de la línea `Cobro <id>` y el `account.payment` del POS.
- [ ] **Step 2: `--dry-run`:** leer la línea de extracto, su asiento (cuenta de suspenso) y la línea 301 del pago; imprimir lo que se haría.
- [ ] **Step 3: Con permiso de Joaquín, `--write`**, probar en este orden hasta que uno funcione: (a) `bank.rec.widget` (crear con `st_line_id`, agregar la línea 301 del pago y validar) si el modelo existe; (b) asiento del extracto: `button_draft`, cambiar la línea de suspenso a cuenta 301 con el partner del pago, `action_post`, y `account.move.line` `reconcile` de esa línea con la 301 del pago. Resultado esperado: el mismo asiento que la conciliación manual (débito 307 / crédito 301 con `full_reconcile_id`, línea `is_reconciled = true`).
- [ ] **Step 4: Revisar el asiento con administración** y anotar en este plan el método elegido.
- [ ] **Step 5: Commit** `chore(mp): prueba de conciliación por API (resultado en el plan)`.

### Task 7: Conciliar en la tarea

**Files:**
- Create: `../Reportes/backend/posMpOdoo.mjs`
- Modify: `../Reportes/backend/posMpJob.mjs`
- Test: `../Reportes/backend/test/posMpOdoo.test.mjs`, `test/posMpJob.test.mjs`

**Interfaces:**
- Consumes: método de Task 6; `odooPayments[key].paymentId` (Task 3).
- Produces:
  - `findStatementLine(mpPaymentId, odoo) -> { id, amount, isReconciled } | null` (diario 35, `payment_ref = "Cobro <id>"`).
  - `reconcileStatementLine(...)` (Task 6).
  - `reconcileStep(entry, odooPayment, deps) -> 'conciliado' | 'esperando' | 'dudoso'` (puro sobre lo leído + escritura inyectada).

- [ ] **Step 1: Tests que fallan:**
  - `reconcileStep: sin línea de extracto → esperando`
  - `reconcileStep: línea ya conciliada → conciliado sin escribir`
  - `reconcileStep: monto igual → concilia y conciliado`
  - `reconcileStep: diferencia de $0,50 → concilia con la diferencia a 141`
  - `reconcileStep: diferencia de $2 → dudoso sin escribir`
  - `reconcileStep: pago de Odoo cancelado (venta anulada) → no concilia`
  - `runMpCycle: verificado + línea importada → conciliado; si todos los cobros MP de la orden quedan conciliados → mpOpen false`
  - `runMpCycle: pago devuelto en Mercado Pago (status refunded/cancelled) → devuelto, sin conciliar`
- [ ] **Step 2: Correr** → FAIL.
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Correr** → PASS.
- [ ] **Step 5: Commit** `feat(mp): conciliación automática de la línea Cobro en Odoo`.

### Task 8: Pantalla de administración "Mercado Pago"

**Files:**
- Create: `../Reportes/backend/posMpAdmin.mjs`
- Modify: `../Reportes/backend/posRoutes.mjs` (rutas `admins`)
- Create: `client/src/pages/admin/MpView.jsx`
- Modify: `client/src/pages/admin/AdminPanel.jsx` (entrada `mercadopago: MpView`)
- Test: `../Reportes/backend/test/posMpAdmin.test.mjs`

**Interfaces:**
- Consumes: estados de Tasks 4, 5, 7; `pos_mp_links`.
- Produces:
  - `GET /admin/mp?localId&status` → `[{ orderId, number, localId, date, customer: { name, docNumber, phone }, key, label, amount, mp }]` con status en `dudoso`, `no_encontrado`, `devuelto`, `pendiente`.
  - `POST /admin/mp/:orderId/assign { key, paymentId }` → valida con `getPayment` que esté aprobado, el monto, y que no esté ligado; queda `verificado` con `resolvedBy`.
  - `POST /admin/mp/:orderId/resolve { key, reason }` → `resuelto` con motivo (no concilia).
  - `GET /admin/mp/surplus?localId&date` → pagos aprobados del `mpStoreId` del local ese día sin ligar.

- [ ] **Step 1: Tests que fallan:**
  - `assignMpPayment: pago aprobado con el monto → verificado y ligado; ya ligado a otra venta → error "Ese pago ya está asignado a <número>"`
  - `assignMpPayment: monto distinto en más de $1 → error`
  - `resolveMpPayment: sin motivo → error; con motivo → resuelto`
  - `listMpIssues: filtra por local y estado y trae teléfono del cliente`
- [ ] **Step 2: Correr** → FAIL.
- [ ] **Step 3: Implementar** backend y la vista (tabla por estado, candidatos con monto/hora/pagador y botón "Asignar"; "Marcar resuelto" con motivo; pestaña "Sobrantes del posnet").
- [ ] **Step 4: Correr** tests y build.
- [ ] **Step 5: Commit** en cada repo `feat(mp): pantalla de administración de Mercado Pago`.

### Task 9: Puesta en marcha

- [ ] **Step 1:** Revisión final de las dos ramas.
- [ ] **Step 2:** Con Joaquín: merge a `main` de Reportes (deploy) y del front; dist con `VITE_API_URL` de producción para que Joaquín lo suba.
- [ ] **Step 3:** Cargar `mpStoreId` de cada local si el seed no lo hizo.
- [ ] **Step 4:** Venta de prueba con transferencia (verificada en el acto) y otra con posnet; al día siguiente ver que las dos líneas `Cobro` quedaron conciliadas solas; revisar con administración.
- [ ] **Step 5:** Anular las ventas de prueba con nota de crédito, como las de gift cards.
