# Cambios web — Plan 1: ambiente seguro, backend y módulo admin

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que Mili pueda cargar, editar, aprobar, rechazar, derivar y recibir cambios y devoluciones web desde el panel admin del punto de venta. Al aprobar y al recibir se generan en Odoo los mismos documentos que hoy carga a mano. Todo corre en local sin poder escribir en el Odoo ni en el Firestore de producción.

**Architecture:**
- Colección nueva `pos_web_returns` en el backend `Reportes`, con un módulo puro de reglas (`posWebReturns.mjs`), uno de persistencia (`posWebReturnsStore.mjs`) y uno de pasos en Odoo (`posWebReturnsOdoo.mjs`). Los pasos de Odoo son idempotentes, con el mismo patrón que `posReturnsConfirm.mjs`.
- Las rutas `/api/pos/admin/web-returns*` quedan para el panel. Las rutas `/api/pos/bot/web-returns*` quedan protegidas por secreto compartido; el bot las va a usar en el plan 2.
- Un guard global en `odoo.mjs` (`ODOO_WRITES=dry`) y un flag `DISABLE_CRONS` hacen seguro el entorno local.

**Tech Stack:**
- Backend: Node ESM, Express 4, firebase-admin (Firestore y Storage), Odoo 16 JSON-RPC, `node --test`.
- Front: React 18 + Vite, CSS modules.

**Spec:** `docs/superpowers/specs/2026-11-20-cambios-web-bot-design.md`

**Repos (rama `feature/cambios-web` en ambos):**
- `BE` = `../Reportes/backend` (repo `Reportes`).
- `FE` = `client/` de este repo.

El plan 2 (el bot) y el plan 3 (avisos al cliente y etiquetas) vienen después.

## Global Constraints

- **Nunca** escribir en el Odoo de producción desde local: `ODOO_WRITES=dry` es obligatorio en `.env.development`, y el backend se niega a arrancar con `NODE_ENV=development` sin ese valor.
- En local se usa **un proyecto de Firebase de pruebas** (`FIREBASE_PROJECT_ID` distinto del de producción). El `.env` de producción no se toca.
- Las tareas automáticas no corren con `DISABLE_CRONS=true`: sincronizaciones, snapshots y `startPosAutoRetry`.
- El bot de producción no se toca en este plan.
- Colección: `pos_web_returns`. Contador: doc `web_returns` en `pos_counters`. Número: `CW-` + 6 dígitos (`CW-000123`).
- Estados (strings exactos): `pendiente_aprobacion`, `rechazada`, `derivada_local`, `aprobada`, `recibida`, `reintegro_pendiente`, `reintegrada`, `cerrada`.
- `kind`: `cambio` | `devolucion`. `reason`: `falla` | `disconformidad`. `channel`: `whatsapp` | `instagram` | `manual`.
- Pedido de cambio en Odoo:
  - `sale.order` **confirmado**, `warehouse_id` 24 (E Commerce), `team_id` 1 (Tienda Nube), `tag_ids` [18] (Cambio).
  - Líneas de producto a $0, salvo la diferencia o el envío (`ENV002EX`).
  - Notas `line_note` en este orden: origen (`IMPORTADO`/`NACIONAL`/`PROVEEDOR` si se conoce), motivo corto en mayúsculas, `ENVIO NUESTRO`/`ENVIO EXTERNO`, y la nota larga `<descripción> CAMBIO PEDIDO ORIGINAL <nro visible> <ENVIO NUESTRO|ENVIO NUBE> <nombre> <teléfono> Dirección: <dirección> · CW-000123`.
- Devolución de stock: asistente `stock.return.picking` sobre el `EC/OUT` original, destino elegido, `origin` = `CW-000123 · <key>`. Se **crea al aprobar** y se **valida al recibir**.
- Plazo web: 30 **días hábiles** desde la fecha del pedido original. No cuentan sábados, domingos ni `settings.webReturns.holidays`. Fuera de plazo se marca `late: true` y no se bloquea.
- El sistema **nunca** devuelve plata ni emite facturas o notas de crédito de cambios web.
- Textos de UI y mensajes de error en español rioplatense, como el resto del punto de venta.
- No hay dependencias nuevas.

## Review Focus

1. **Doble clic o dos personas aprobando a la vez:** se crea un solo `sale.order` y una sola devolución. El reclamo de aprobación es transaccional y los pasos adoptan lo que ya existe por `origin` (Task 4 y Task 6).
2. **Aprobación que falla a mitad de camino en Odoo:** el reintento sigue desde el último paso guardado sin duplicar, y la solicitud queda en `pendiente_aprobacion` con `odoo.error` visible (Task 6).
3. **Número de Tienda Nube que no existe, que no tiene pedido `TN…` en Odoo o que no salió de E Commerce:** error claro, sin crear la solicitud (Task 5).
4. **Producto que el depósito ya devolvió a mano en Odoo:** la cantidad devolvible lo descuenta (`qtyReturnedBefore`). Si ya no queda nada, no se puede aprobar (Task 5 y Task 6).
5. **"Recibida" cuando el depósito ya validó la devolución en Odoo, o la canceló:** si está validada, pasa a `recibida` sin error. Si está cancelada, muestra un error que pide recrearla (Task 6).

---

### Task 0: Ramas y entorno local de pruebas

**Files:**
- Create: `BE/.env.development.example`
- Modify: `BE/README.md` (sección "Desarrollo local seguro")
- Create: `BE/runtimeFlags.mjs`
- Modify: `BE/index.mjs:390-402`
- Test: `BE/test/runtimeFlags.test.mjs`

**Interfaces:**
- Produces:
  - `backgroundJobsEnabled(env = process.env): boolean`: false si `env.DISABLE_CRONS === 'true'`.
  - `assertSafeDevEnv(env = process.env): void`: tira error si `env.NODE_ENV === 'development'` y `env.ODOO_WRITES !== 'dry'`.

- [ ] **Step 1:** En `Reportes`, `git switch -c feature/cambios-web` desde `main`. Confirmar en Railway que el servicio `reportes-altorancho` despliega solo `main`; solo lectura: `railway status` o la configuración del servicio.
- [ ] **Step 2: Prerrequisito del usuario.** Joaquín crea un proyecto de Firebase de pruebas con Firestore y Storage, más una cuenta de servicio, y completa `BE/.env.development` a partir del ejemplo. El ejemplo lleva:
  - `NODE_ENV=development`, `ODOO_WRITES=dry`, `DISABLE_CRONS=true`.
  - `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `FIREBASE_STORAGE_BUCKET` del proyecto de pruebas.
  - `ODOO_*` y `TN_*` reales, solo para lectura.
  - `POS_AUTH_SECRET` distinto del de producción.
  - `POS_SUPERADMIN_*`.
  - `POS_BOT_SECRET`.
  - `POS_INVOICING_ENABLED` sin definir.
- [ ] **Step 3: Write the failing test** `runtimeFlags.test.mjs`:
  - `backgroundJobsEnabled({DISABLE_CRONS:'true'}) === false` y `backgroundJobsEnabled({}) === true`.
  - `assertSafeDevEnv({NODE_ENV:'development'})` tira `/ODOO_WRITES=dry/`.
  - `assertSafeDevEnv({NODE_ENV:'development', ODOO_WRITES:'dry'})` no tira.
  - `assertSafeDevEnv({})` no tira.
- [ ] **Step 4:** Correr `node --test test/runtimeFlags.test.mjs`. Esperado: FAIL, módulo no encontrado.
- [ ] **Step 5:** Implementar `runtimeFlags.mjs`. En `index.mjs`:
  - Llamar `assertSafeDevEnv()` al arrancar.
  - Envolver los `cron.schedule(...)` y `startPosAutoRetry()` en `if (backgroundJobsEnabled())`.
  - Loguear `[server] modo dev: crons apagados, escrituras Odoo simuladas` cuando corresponda.
  - Agregar el script `"dev:safe": "node --env-file=.env.development --watch index.mjs"` en `package.json` (Node ≥ 20.6; funciona en Windows porque no usa la sintaxis `VAR=x` del shell).
  - `.env.development` incluye `DOTENV_CONFIG_PATH=.env.development`. Así los `import 'dotenv/config'` de `index.mjs`, `odoo.mjs` y `firestore.mjs` vuelven a leer el archivo de dev y **nunca el `.env` de producción**. Si no, una variable que falte en dev se completaría con el valor de producción.
  - `assertSafeDevEnv` también tira error si `NODE_ENV==='development'` y `DOTENV_CONFIG_PATH` no termina en `.env.development`. Agregar ese caso al test del Step 3.
- [ ] **Step 6:** Correr `node --test test/runtimeFlags.test.mjs`. Esperado: PASS. Después correr `npm test`; esperado: los mismos resultados que en `main`.
- [ ] **Step 7:** Commit: `chore: modo dev seguro (crons apagados, guard de escrituras Odoo)`.

### Task 1: Guard de escrituras en Odoo (`ODOO_WRITES=dry`)

**Files:**
- Modify: `BE/odoo.mjs` (`callKw`)
- Test: `BE/test/odooDryRun.test.mjs`

**Interfaces:**
- Produces:
  - `isReadMethod(method: string): boolean`. Allowlist: `search_read`, `read`, `search`, `search_count`, `read_group`, `fields_get`, `name_search`, `name_get`, `default_get`, `check_access_rights`, `onchange`.
  - `dryWriteResult(model, method, args): any`:
    - `create` con `args[0]` array → array de ids negativos del mismo largo.
    - `create` con objeto → un id negativo.
    - Cualquier otro método → `{ res_id: <id negativo>, dryRun: true }`.
  - `dryWriteLog(): Array<{model, method, args, at}>`: en memoria, últimas 500.
  - Con `process.env.ODOO_WRITES === 'dry'`, `callKw` **no hace RPC** para métodos que no son de lectura: loguea `[odoo:dry] model.method` y devuelve `dryWriteResult`.

- [ ] **Step 1: Write the failing test.** Con `ODOO_WRITES='dry'` y `globalThis.fetch` reemplazado por un espía:
  - `callKw('sale.order','create',[[{a:1},{b:2}]])` devuelve 2 ids negativos distintos y el espía de fetch no se llamó.
  - `callKw('stock.picking','button_validate',[[5]])` devuelve un objeto con `dryRun === true`.
  - `callKw('sale.order','search_read',[[]])` sí llama a fetch.
  - `dryWriteLog()` tiene 2 entradas.
- [ ] **Step 2:** Correr `node --test test/odooDryRun.test.mjs`. Esperado: FAIL.
- [ ] **Step 3:** Implementar en `odoo.mjs`. El chequeo de `process.env` va en cada llamada, no al importar, para que el test lo pueda setear.
- [ ] **Step 4:** Correr el test y después `npm test`. Esperado: PASS en ambos.
- [ ] **Step 5:** Commit: `feat(odoo): ODOO_WRITES=dry simula toda escritura`.

### Task 2: Configuración de cambios web

**Files:**
- Modify: `BE/posConfig.mjs` (`DEFAULT_SETTINGS`, `validateSettings`)
- Create: `BE/scripts/lookupWebReturnIds.mjs` (solo lectura)
- Test: `BE/test/posConfig.test.mjs` (agregar casos)

**Interfaces:**
- Produces: `settings.webReturns` con esta forma:

```js
{
  warehouseId: 24, teamId: 1, tagId: 18,
  returnPickingTypeId: 167,
  shippingProductId: null,        // id de product.product [ENV002EX]
  windowBusinessDays: 30,
  holidays: [],                   // ['2026-12-08', ...]
  destinations: [                 // en este orden
    { id: 'fallas',   label: 'Fallas',      locationId: null },  // Fall/Stock
    { id: 'ecommerce',label: 'E Commerce',  locationId: null },  // EC/Stock
    { id: 'belgrano', label: 'Belgrano',    locationId: null },  // BL/Stock
    { id: 'lomas',    label: 'Las Lomas',   locationId: null },  // LL/Stock
    { id: 'rolon',    label: 'Rolón',       locationId: null },  // RL/Stock
  ],
  defaultDestinationByReason: { falla: 'fallas', disconformidad: 'ecommerce' },
}
```

- Produces: `webReturnDestinationsOf(settings): Array<{id,label,locationId}>`, solo las que tienen `locationId`.

- [ ] **Step 1:** Escribir y correr `scripts/lookupWebReturnIds.mjs`. Solo hace `search_read` sobre `stock.location` (complete_name en Fall/Stock, EC/Stock, BL/Stock, LL/Stock y RL/Stock), sobre `product.product` (`default_code = 'ENV002EX'`) y sobre `stock.picking.type` 167. Anotar los ids que imprime.
- [ ] **Step 2: Write the failing test.**
  - `validateSettings({...DEFAULT_SETTINGS, webReturns: {...,windowBusinessDays: 0}})` tira `/plazo/`.
  - Un `holidays` con fecha mal formada tira `/feriado/`.
  - `webReturnDestinationsOf` filtra los `locationId` null.
- [ ] **Step 3:** Correr el test. Esperado: FAIL.
- [ ] **Step 4:** Implementar, cargando los ids del Step 1 en `DEFAULT_SETTINGS.webReturns`. `getSettings()` mezcla los defaults con lo guardado, así que `webReturns` existe aunque Firestore no lo tenga.
- [ ] **Step 5:** Correr el test. Esperado: PASS.
- [ ] **Step 6:** Commit: `feat(config): ajustes de cambios web`.

### Task 3: Reglas puras (`posWebReturns.mjs`)

**Files:**
- Create: `BE/posWebReturns.mjs`
- Test: `BE/test/posWebReturns.test.mjs`

**Interfaces:**
- Produces:
  - `STATUSES` (los 8 strings).
  - `TRANSITIONS`: `{ approve: ['pendiente_aprobacion'→'aprobada'], reject: [pendiente→rechazada], derive: [pendiente→derivada_local], receive: [aprobada→recibida], refundDone: [reintegro_pendiente→reintegrada], close: [recibida|reintegrada→cerrada] }`. Al recibir, el estado pasa a `reintegro_pendiente` si `money.refundPending > 0`.
  - `assertTransition(request, action): string`: devuelve el estado nuevo o tira `No se puede <acción> una solicitud <estado>`.
  - `canEdit(request): boolean`: solo en `pendiente_aprobacion`.
  - `validateDraft(input, { settings }): Draft`: normaliza y valida. Tira errores en español:
    - `Falta el motivo` si falta `reason`.
    - `En una falla hacen falta fotos o video` si `reason==='falla'` y `evidence` está vacío.
    - `Elegí qué producto vuelve` si `returnLines` está vacío.
    - `Elegí el producto nuevo` si `kind==='cambio'` y `newLines` está vacío.
    - `Elegí cómo vuelve el producto` si falta `logistics.mode`.
  - `businessDaysBetween(fromISO, toISO, holidays): number`.
  - `isLate(purchaseDateISO, nowISO, settings): boolean`.
  - `suggestedDestination(reason, settings): string`.
  - `computeMoney({ kind, returnLines, newLines, shippingCharge }): { returnValue, newValue, net, differenceToCollect, refundPending }`:
    - `returnValue` = Σ qty·unitValue de las devueltas.
    - `newValue` = Σ qty·price de las nuevas.
    - Devolución: `refundPending = returnValue`.
    - Cambio: `net = newValue − returnValue`; si `net > 0`, `differenceToCollect = net + shippingCharge`; si `net < 0`, `refundPending = −net`.
    - Redondeo con `round2` de `posPricing.mjs`.
  - `buildOdooNoteLines(request): string[]`: los textos de las `line_note`, en el orden de Global Constraints.
  - `historyEntry(action, user, diff, now): {at, by, action, diff}`.

- [ ] **Step 1: Write the failing tests:**
  - `assertTransition({status:'pendiente_aprobacion'},'approve') === 'aprobada'`.
  - `assertTransition({status:'aprobada'},'approve')` tira `/No se puede aprobar/`.
  - `receive` con `money.refundPending: 500` devuelve `'reintegro_pendiente'`, y con `0` devuelve `'recibida'`.
  - `businessDaysBetween('2026-11-20','2026-11-27',[]) === 5` y `businessDaysBetween('2026-12-04','2026-12-09',['2026-12-08']) === 2`.
  - `isLate` es true con 31 días hábiles y false con 30.
  - `computeMoney` de un cambio de $10.000 por $12.500 con envío $3.000 da `differenceToCollect 5500`; de $10.000 por $8.000 da `refundPending 2000`; una devolución de $10.000 da `refundPending 10000`.
  - `validateDraft` de una falla sin evidencia tira `/fotos o video/`.
  - `buildOdooNoteLines` de una falla con origen `IMPORTADO` y envío nuestro da `['IMPORTADO','ROTURA','ENVIO NUESTRO', <larga>]`. La larga contiene `CAMBIO PEDIDO ORIGINAL 123456` y termina en `CW-000123`.
- [ ] **Step 2:** Correr `node --test test/posWebReturns.test.mjs`. Esperado: FAIL.
- [ ] **Step 3:** Implementar `posWebReturns.mjs`. Es puro: sin imports de Firestore ni de Odoo.
- [ ] **Step 4:** Correr el test. Esperado: PASS.
- [ ] **Step 5:** Commit: `feat(cambios-web): reglas, estados y montos`.

### Task 4: Persistencia (`posWebReturnsStore.mjs`)

**Files:**
- Create: `BE/posWebReturnsStore.mjs`
- Test: `BE/test/posWebReturnsStore.test.mjs`. Usar el fake de Firestore que usen los tests de `posOrders`/`posCredits`. Si no hay ninguno, crear `BE/test/helpers/fakeFirestore.mjs` que soporte `collection().doc().get/set/update`, `where().orderBy().limit().get()` y `runTransaction`.

**Interfaces:**
- Consumes: `posWebReturns.mjs` (Task 3).
- Produces (todas reciben `db = getDb()` como último parámetro opcional):
  - `createWebReturn(draft, user, now = new Date()): Promise<Request>`: asigna `number` con el contador en transacción, deja `status: 'pendiente_aprobacion'` y agrega `history: [created]`.
  - `getWebReturn(id): Promise<Request>`: tira `Solicitud no encontrada`.
  - `listWebReturns({ status, q, limit = 100 }): Promise<Request[]>`: ordenadas por `createdAt` desc. `q` filtra en memoria por `number`, `purchase.ref`, `customer.name` y `customer.phone`.
  - `countPending(): Promise<number>`.
  - `updateDraft(id, patch, user): Promise<Request>`: en transacción; tira si no `canEdit`.
  - `claimTransition(id, action, user, extra = {}): Promise<{ request, previousStatus }>`: transacción que valida con `assertTransition`, marca `busy: action` y tira `Otra persona está procesando esta solicitud` si ya hay un `busy`.
  - `finishTransition(id, { status, patch, user, action }): Promise<Request>`: limpia `busy` y agrega historial.
  - `failTransition(id, error): Promise<void>`: limpia `busy` y guarda `odoo.error`.
  - `saveOdooSteps(id, steps): Promise<void>`.

- [ ] **Step 1: Write the failing tests:**
  - Dos `createWebReturn` seguidos dan `CW-000001` y `CW-000002`.
  - `updateDraft` sobre una solicitud `aprobada` tira `/no se puede editar/i`.
  - Dos `claimTransition(id,'approve')` en paralelo (`Promise.allSettled`): uno se cumple y el otro tira `/Otra persona/`.
  - `countPending` cuenta solo `pendiente_aprobacion`.
- [ ] **Step 2:** Correr el test. Esperado: FAIL.
- [ ] **Step 3:** Implementar. Agregar el índice compuesto `status` + `createdAt` desc en `BE/firestore.indexes.json`.
- [ ] **Step 4:** Correr el test. Esperado: PASS.
- [ ] **Step 5:** Commit: `feat(cambios-web): persistencia con aprobación transaccional`.

### Task 5: Compra web por número visible de Tienda Nube

**Files:**
- Modify: `BE/tiendanube.mjs` (agregar `findOrderByNumber`)
- Create: `BE/posWebReturnsPurchase.mjs`
- Test: `BE/test/posWebReturnsPurchase.test.mjs`

**Interfaces:**
- Produces:
  - `findOrderByNumber(number: string): Promise<{ id, number, createdAt, customer: {name,email,phone,identification}, shippingAddress } | null>` en `tiendanube.mjs`. Hace `GET /orders?q=<number>` y se queda con la que tenga `number` exacto.
  - `resolveWebPurchase(tnNumber, deps = defaultDeps()): Promise<{ tn, purchase, returnable }>`:
    1. `tn = deps.findOrderByNumber(tnNumber)`. Si no existe, tira `No encontramos el pedido #<n> en Tienda Nube`.
    2. `sale.order` con `name = 'TN' + tn.id`. Si no existe, tira `El pedido #<n> todavía no está en Odoo`.
    3. `purchase = getPurchase('web', saleOrderId)` (de `posReturnsService.mjs`).
    4. `returnable` = líneas con `qtyBought − qtyReturnedBefore > 0`. Si no queda ninguna, tira `Ese pedido ya no tiene productos para devolver`.
  - `resolveReturnLine(purchase, { purchaseLineId, qty }): ReturnLine`: tira si `qty > qtyBought − qtyReturnedBefore`.

- [ ] **Step 1:** Verificación de solo lectura: un script de una vez, sin commitear, toma 3 pedidos de Tienda Nube con `fetchOrdersSince` y confirma que existe `sale.order` `TN<id>`. Si el formato no coincide, frenar y avisar, porque cambia el Step 3.
- [ ] **Step 2: Write the failing tests** con deps falsas para Tienda Nube, Odoo y `getPurchase`:
  - Número inexistente tira `/No encontramos el pedido #99999/`.
  - Pedido de Tienda Nube sin pedido en Odoo tira `/todavía no está en Odoo/`.
  - Una línea `qtyBought 2, qtyReturnedBefore 2` queda afuera de `returnable`.
  - `resolveReturnLine` con qty 3 sobre una línea con disponible 1 tira `/Solo se puede devolver 1/`.
- [ ] **Step 3:** Correr los tests. Esperado: FAIL.
- [ ] **Step 4:** Implementar.
- [ ] **Step 5:** Correr los tests. Esperado: PASS.
- [ ] **Step 6:** Commit: `feat(cambios-web): compra web por número de Tienda Nube`.

### Task 6: Pasos en Odoo al aprobar y al recibir (`posWebReturnsOdoo.mjs`)

**Files:**
- Create: `BE/posWebReturnsOdoo.mjs`
- Create: `BE/posWebReturnsService.mjs` (orquesta store + odoo)
- Test: `BE/test/posWebReturnsOdoo.test.mjs`

**Interfaces:**
- Consumes:
  - `createReturnPicking`, `validatePicking`, `findPickingByOrigin`, `readMoves`, `returnedQtyByMove`, `allocateToMoves` de `posReturnsOdoo.mjs`.
  - `buildOdooNoteLines` (Task 3).
  - `claimTransition`, `finishTransition`, `failTransition` y `saveOdooSteps` (Task 4).
  - `settings.webReturns` (Task 2).
- Produces:
  - `planWebReturnPickings(request, movesById, returnedByMove, settings): Array<{ key, pickingId, locationId, items }>`. Es puro. Agrupa por picking original y destino: `key = 'pick:<pickingId>:<destinationId>'`.
  - `runApprovalSteps(request, settings, deps): Promise<steps>`. Pasos en orden; guarda con `deps.saveOdooSteps` después de cada uno y saltea lo que ya está:
    1. **Solo en cambio:** `sale.order`. Primero busca por `client_order_ref = request.number`. Si no existe, lo crea con `partner_id` del pedido original, `warehouse_id`, `team_id`, `tag_ids: [[6,0,[tagId]]]` y `client_order_ref: request.number`. Las `order_line` son: productos nuevos (`price_unit` = la diferencia asignada, o 0), la línea de envío si `shippingCharge > 0`, y las `line_note` (`display_type: 'line_note'`). Después `action_confirm`.
    2. **Evidencia:** `ir.attachment` create con `res_model 'sale.order'` y `res_id`, y después `message_post` con `attachment_ids`. En devoluciones va sobre el `sale.order` TN original.
    3. **Devoluciones de stock:** por cada grupo del plan, `findPickingByOrigin('<number> · <key>')`; si no existe, `createReturnPicking`. **No valida.**
  - `runReceiveSteps(request, deps): Promise<steps>`: por cada devolución, lee el estado.
    - `done`: no hace nada.
    - `cancel`: tira `La devolución <name> está cancelada en Odoo: recreala desde el detalle`.
    - Cualquier otro: `validatePicking(id, lotsByProduct)`.
  - En `posWebReturnsService.mjs`:
    - `approve(id, user, deps)`: `claimTransition`, después `runApprovalSteps` y después `finishTransition`. Si algo falla, `failTransition` y relanza.
    - `receive(id, user, deps)`: lo mismo con `runReceiveSteps`.
    - `reject(id, user, reason)`, `derive(id, user, localId)`, `refundDone(id, user, note)` y `close(id, user)`: solo cambian el estado.
    - El `money` se recalcula con `computeMoney` antes de aprobar.

- [ ] **Step 1: Write the failing tests** con un `odoo` falso que registra las llamadas:
  - Aprobar un cambio llama, en orden: `sale.order.create` con `warehouse_id 24`, `team_id 1`, `tag_ids [[6,0,[18]]]` y 4 líneas `line_note`; `sale.order.action_confirm`; `ir.attachment.create`; `message_post`; `stock.return.picking.create`; `create_returns`. **No** llama a `button_validate`.
  - Reintento después de que falle `create_returns`, con `steps.saleOrder` ya guardado: no vuelve a crear el `sale.order`.
  - Reintento con la devolución ya existente por `origin`: no la recrea.
  - `planWebReturnPickings` con 2 líneas del mismo `EC/OUT` y mismo destino da un solo grupo con 2 items.
  - `runReceiveSteps` con una devolución `done` no llama a `validatePicking`; con una `cancel` tira `/cancelada en Odoo/`.
  - `runReceiveSteps` con `ODOO_WRITES='dry'` y una devolución de id negativo (creada en dry) no lee ni valida nada en Odoo y la marca `done`.
  - `approve` cuando `runApprovalSteps` tira: el estado sigue en `pendiente_aprobacion` y `odoo.error` queda guardado.
- [ ] **Step 2:** Correr los tests. Esperado: FAIL.
- [ ] **Step 3:** Implementar los dos módulos. Todas las llamadas a Odoo pasan por `deps.odoo` (por defecto `defaultOdoo` de `posOdoo.mjs`) o por las funciones de `posReturnsOdoo.mjs`.
- [ ] **Step 4:** Correr los tests y después `npm test`. Esperado: PASS en ambos.
- [ ] **Step 5:** Commit: `feat(cambios-web): pedido de cambio y devoluciones en Odoo`.

### Task 7: Rutas del panel y del bot, y evidencia en Storage

**Files:**
- Create: `BE/posWebReturnsRoutes.mjs` (router montado desde `posRoutes.mjs`)
- Create: `BE/posWebReturnsEvidence.mjs`
- Modify: `BE/posRoutes.mjs` (montar el router)
- Test: `BE/test/posWebReturnsRoutes.test.mjs`

**Interfaces:**
- Produces:
  - `requireBotKey(req,res,next)`. Compara `x-pos-bot-key` con `process.env.POS_BOT_SECRET` usando `crypto.timingSafeEqual`. Responde 503 `Integración con el bot no configurada` si falta la variable, y 401 si la clave no coincide.
  - `saveEvidence({ requestId, base64, mimetype, uploadedBy }): Promise<{ storagePath, kind, mimetype }>`. Acepta `image/jpeg`, `image/png`, `image/webp`, `video/mp4`, `application/pdf`, hasta 15 MB. Guarda en el bucket `FIREBASE_STORAGE_BUCKET`, en `pos-web-returns/<id>/<uuid>.<ext>`.
  - `evidenceUrl(storagePath): Promise<string>`: URL firmada de 1 hora.
  - Rutas del panel, todas con el guard `admins` de `posRoutes.mjs`:
    - `GET    /admin/web-returns?status=&q=`: lista. Cada ítem trae `id`, `number`, `status`, `kind`, `reason`, `customer.name`, `purchase.ref`, `createdAt`, `late` y `busy`.
    - `GET    /admin/web-returns/count`: `{ pending }`.
    - `GET    /admin/web-returns/:id`: detalle, con `evidence[].url` firmada y `destinations` (de `webReturnDestinationsOf`).
    - `GET    /admin/web-returns/purchase/:tnNumber`: `resolveWebPurchase`, para la carga manual.
    - `POST   /admin/web-returns`: carga manual (`channel:'manual'`). El `body` sigue la forma de `validateDraft`.
    - `PATCH  /admin/web-returns/:id`: `updateDraft`.
    - `POST   /admin/web-returns/:id/evidence`: body `{ base64, mimetype }`, con `express.json({ limit: '25mb' })` solo en esta ruta.
    - `POST   /admin/web-returns/:id/{approve|reject|derive|receive|refund-done|close}`.
    - `POST   /admin/web-returns/:id/label`: igual que evidence, pero guarda en `logistics.labelPath`.
  - Rutas del bot (`requireBotKey`), para el plan 2:
    - `GET  /bot/web-returns/purchase?ref=&phone=`: compara teléfonos por los últimos 8 dígitos; si no coinciden, responde 403 `El teléfono no coincide con el pedido`.
    - `POST /bot/web-returns`: `channel` whatsapp o instagram, y `botConversationId`.
    - `POST /bot/web-returns/:id/evidence`.
    - `GET  /bot/web-returns/:id`: `{ number, status, rejectReason }`.

- [ ] **Step 1: Write the failing tests:**
  - `requireBotKey` sin `POS_BOT_SECRET` responde 503; con una clave errónea, 401; con la correcta, llama a `next`. Usar objetos `req`/`res` falsos.
  - `saveEvidence` con `text/html` tira `/Tipo de archivo no permitido/`, y con 16 MB tira `/hasta 15 MB/`. El bucket es inyectable como parámetro `bucket`.
  - Teléfonos: `+54 9 11 5555-1234` coincide con `1155551234`, y `11 4444 0000` no.
- [ ] **Step 2:** Correr los tests. Esperado: FAIL.
- [ ] **Step 3:** Implementar. Los errores pasan por `handle()` y `statusOf()` de `posRoutes.mjs` (exportar `handle` si hace falta). El usuario para el historial es `req.posUser.name`, o `'bot'` en las rutas del bot.
- [ ] **Step 4:** Correr los tests y después `npm test`. Esperado: PASS en ambos.
- [ ] **Step 5:** Commit: `feat(cambios-web): API del panel y del bot, evidencia en Storage`.

### Task 8: Front, lista "Cambios web" con badge

**Files:**
- Create: `FE/src/lib/webReturns.js`
- Create: `FE/src/pages/admin/WebReturnsView.jsx`
- Create: `FE/src/pages/admin/webReturns.module.css`
- Modify: `FE/src/pages/admin/AdminPanel.jsx`

**Interfaces:**
- Consumes: las rutas `/admin/web-returns*` (Task 7) mediante `api()` de `lib/api.js`.
- Produces:
  - `STATUS_LABELS`: `pendiente_aprobacion` 'Pendiente', `aprobada` 'Aprobada', `recibida` 'Recibida', `reintegro_pendiente` 'Reintegro pendiente', `reintegrada` 'Reintegrada', `rechazada` 'Rechazada', `derivada_local` 'Derivada a local', `cerrada` 'Cerrada'.
  - `KIND_LABELS`, `REASON_LABELS`.
  - `fetchPendingCount(): Promise<number>`.

- [ ] **Step 1:** Agregar `{ value: 'cambios-web', label: 'Cambios web', badge }` al principio de `ITEMS`. `AdminPanel` consulta `fetchPendingCount()` al montar y cada 60 s; si falla, el badge queda en 0, sin mostrar error.
- [ ] **Step 2:** Armar `WebReturnsView`:
  - Pestañas por estado. La inicial es "Pendiente"; además están "En curso" (`aprobada`, `recibida`, `reintegro_pendiente`) y "Todas".
  - Buscador por CW, TN, nombre o teléfono.
  - Tabla con N°, fecha, cliente, pedido TN, tipo, motivo, la marca "fuera de plazo" y el estado.
  - Al hacer clic en una fila se abre el detalle (Task 9). Botón "Nueva solicitud" (Task 10).
  - Para cargar la lista usa `useApiData`, y reusa los estilos de `admin.module.css`.
- [ ] **Step 3:** Correr `npm run build` en `client/`. Esperado: compila sin errores.
- [ ] **Step 4:** Commit: `feat(admin): lista de cambios web con badge`.

### Task 9: Front, detalle y acciones

**Files:**
- Create: `FE/src/pages/admin/WebReturnDetail.jsx`

**Interfaces:**
- Consumes: `GET /admin/web-returns/:id` y las acciones de Task 7.

- [ ] **Step 1:** Armar el detalle, con el `Drawer` ancho de `adminParts.jsx` o una página aparte dentro de la vista:
  - Cliente y compra, con la marca de fuera de plazo.
  - Líneas que vuelven, con su destino, y productos nuevos.
  - Montos (`differenceToCollect` y `refundPending`).
  - Galería de evidencia: `<img>` o `<video controls>` con la URL firmada.
  - Logística, historial y `odoo` (nombres de documentos, o el `error` en rojo con el botón "Reintentar aprobación").
- [ ] **Step 2:** Botones según el estado:
  - **Pendiente:** Editar (habilita el formulario de Task 10 con los datos), Aprobar (confirma con un resumen de lo que va a crear en Odoo), Rechazar (motivo obligatorio), Derivar a local (elegir el local).
  - **Aprobada:** Subir etiqueta, Marcar recibida.
  - **Reintegro pendiente:** Marcar reintegro hecho (nota opcional).
  - **Recibida o reintegrada:** Cerrar.
  - Mientras la solicitud tenga `busy`, los botones quedan deshabilitados con el texto "Procesando…".
- [ ] **Step 3:** Correr `npm run build`. Esperado: compila.
- [ ] **Step 4:** Commit: `feat(admin): detalle y acciones de cambios web`.

### Task 10: Front, carga manual y edición

**Files:**
- Create: `FE/src/pages/admin/WebReturnForm.jsx`

**Interfaces:**
- Consumes:
  - `GET /admin/web-returns/purchase/:tnNumber`.
  - El buscador de catálogo que ya usa el vendedor, para los productos nuevos. Reusar su endpoint y componente; el guard `sellers` incluye a admin.
  - `POST /admin/web-returns`, `PATCH /admin/web-returns/:id` y `POST /:id/evidence`.

- [ ] **Step 1:** Armar el formulario, en este orden:
  1. N° de pedido de Tienda Nube y botón Buscar; muestra cliente, fecha y si está fuera de plazo.
  2. Productos que vuelven, con cantidad tope = disponible.
  3. Tipo (cambio o devolución) y motivo (falla o disconformidad), con una nota corta del motivo.
  4. Si es cambio, el producto nuevo con el buscador de catálogo, y el precio a cobrar (por defecto 0).
  5. Logística: modo, quién paga, costo del envío, dirección (prellenada desde Tienda Nube) y zona (AMBA o interior).
  6. Destino de la devolución: el sugerido según el motivo, editable.
  7. Evidencia: input de archivos múltiples, que se sube después de crear.
  8. Origen del producto (`IMPORTADO`/`NACIONAL`/`PROVEEDOR`/vacío).

  Muestra en vivo los montos con la misma fórmula de `computeMoney`. La fuente de verdad es el servidor; la vista solo es informativa.
- [ ] **Step 2:** Correr `npm run build`. Esperado: compila.
- [ ] **Step 3:** Commit: `feat(admin): carga manual y edición de cambios web`.

### Task 11: Prueba de punta a punta en local

**Files:** ninguno (verificación). Si aparece un error, se corrige en la task que corresponda.

- [ ] **Step 1:** Levantar el backend: `cd ../Reportes/backend && npm run dev:safe`. El log tiene que decir `modo dev: crons apagados, escrituras Odoo simuladas` y el `FIREBASE_PROJECT_ID` de pruebas.
- [ ] **Step 2:** Levantar el front: `cd client && npm run dev`, con `VITE_API_URL` sin definir (va a localhost:3000). Entrar a `/#/admin` con el superadmin sembrado en el Firebase de pruebas.
- [ ] **Step 3:** Cargar a mano un cambio por falla de un pedido real reciente de Tienda Nube, con una foto, y aprobarlo. En el log tienen que aparecer `[odoo:dry] sale.order.create`, `action_confirm`, `ir.attachment.create`, `message_post`, `stock.return.picking.create` y `create_returns`, en ese orden, con `warehouse_id 24` y las 4 notas. La solicitud queda `aprobada`.
- [ ] **Step 4:** Marcar recibida. En modo dry los ids son negativos y `runReceiveSteps` los saltea (test de Task 6). Verificar el estado `recibida`, o `reintegro_pendiente` si es una devolución.
- [ ] **Step 5:** Rechazar otra solicitud y derivar una tercera. Verificar el historial.
- [ ] **Step 6:** Confirmar que no se escribió nada en producción: en la consola del Firebase de **producción**, `pos_web_returns` no existe. Correr una búsqueda de solo lectura en Odoo de `sale.order` con `client_order_ref ilike 'CW-'`: 0 resultados.
- [ ] **Step 7:** Commit de las correcciones, si hubo. Después usar la skill `superpowers:finishing-a-development-branch`; **no** se mergea a `main` sin que Joaquín lo pida.
