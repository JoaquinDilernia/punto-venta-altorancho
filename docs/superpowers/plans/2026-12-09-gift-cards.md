# Gift cards en el POS — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cobrar con gift cards de Tiendanube en el POS: validar el código, restarlo del total, desactivarlo en Tiendanube al confirmar y mandarlo a Odoo como línea GFT en −1.

**Architecture:** Lógica pura nueva en `backend/posGiftCards.mjs` (validar cupón, elegir SKU, ubicar las gifts en los pedidos de Odoo). Los totales se extienden en `posPricing.mjs` (descuentos solo sobre la diferencia, como en los cambios). El código se reserva en Firestore (`pos_gift_cards`) al cargarlo. La desactivación en Tiendanube corre en `claimAndConfirmPos` antes de crear nada en Odoo. Front: un bloque nuevo en `PaymentBox.jsx`.

**Tech Stack:** Node ESM + `node:test` (backend en `../Reportes/backend`), Firestore, Odoo JSON-RPC, API de Tiendanube v1; React + Vite (`client/`).

**Spec:** `docs/superpowers/specs/2026-12-09-gift-cards-design.md`

## Global Constraints

- Backend: `C:\…\DEV-ALTORANCHO\Reportes\backend` (repo reportes-altorancho). Front: `punto-venta-altorancho/client`. En cada repo, rama `feat/gift-cards` desde `main`.
- Tests del backend: `cd backend && node --test test/<archivo>.test.mjs`. Toda la suite: `npm test`.
- Código: mayúsculas, sin espacios ni guiones; válido solo si coincide con `/^GF[0-9A-F]{10}$/`.
- Cupón válido: `type === 'absolute'`, `valid === true`, `used < max_uses` (si `max_uses` es null, cuenta como sin límite y se acepta), `start_date <= hoy <= end_date` cuando vienen (fechas `YYYY-MM-DD`, hora Argentina).
- SKU: `product.product` activo con `default_code` que empiece con `GFT` y `|withIva(lst_price) − monto| < 1`.
- Línea de Odoo: `qty: -1`, `unitPrice: netOfIva(monto)`, `discountPct: 0`, `name: 'GIFT CARD <código>'`.
- No se permite gift con: lista Directorio, venta interna (`invoiceModeOf(order) === 'internal'`), `returnLines` (cambio).
- Descuento por medio de pago y extra: solo sobre `max(0, productos − gifts)`.
- Mensajes al usuario en castellano rioplatense, como el resto del POS.
- Nunca usar el MCP `tiendanube-drive` / `odoo-drive`: son de otra empresa. Para Tiendanube va `backend/tiendanube.mjs` con `TN_*` del `.env`.

## Review Focus

1. Código con espacios o en minúscula (`" GF7D F5D4 3414"` ya pasó en Odoo): se normaliza y se acepta → test en Task 1.
2. Reintento de una confirmación que ya desactivó el código y falló en Odoo: la revalidación **no** tiene que rechazar el código por `valid: false` si fue esta orden la que lo desactivó → test en Task 5.
3. Mismo código en dos ventas a la vez: la segunda tiene que recibir "está en otra venta" → test en Task 3.
4. Se cargó la gift y después se quitaron productos, y ahora la compra es menor que la gift: el preview avisa y la confirmación falla, sin tocar Tiendanube → test en Task 4.
5. Tiendanube falla a mitad de camino con dos gifts (una desactivada, la otra no): se reactiva la primera y la venta no se confirma → test en Task 5.

---

### Task 1: Lógica pura de gift cards

**Files:**
- Create: `Reportes/backend/posGiftCards.mjs`
- Test: `Reportes/backend/test/posGiftCards.test.mjs`

**Interfaces:**
- Produces:
  - `normalizeGiftCode(raw: string) -> string`: mayúsculas, sin espacios ni `-`.
  - `isGiftCode(code: string) -> boolean`.
  - `giftCouponError(coupon|null, todayYmd: string) -> string|null`: `null` si sirve. Si no, uno de: `'No existe una gift card con ese código'`, `'No es una gift card'` (no es `absolute`), `'Esta gift card ya fue usada o está desactivada'`, `'Esta gift card todavía no está vigente'`, `'Esta gift card está vencida'`.
  - `giftAmountOf(coupon) -> number`: `round2(Number(coupon.value))`.
  - `pickGiftProduct(products: {id, default_code, lst_price}[], amount: number) -> {productId, sku}|null`.
  - `giftTotal(giftCards) -> number`: suma de `amount`.
  - `assignGiftsToGroups(groups: {group, amount}[], gifts: {code, amount}[]) -> Map<group, code[]>`: algoritmo de abajo. Tira `Error('La gift card <code> ($X) no entra en ningún pedido: …')`.
  - `giftOdooLine(gift: {code, amount, productId}) -> {productId, qty: -1, unitPrice, discountPct: 0, name}`.

- [ ] **Step 1: Write the failing tests**

```js
test('normaliza código con espacios y minúsculas', () => {
  assert.equal(normalizeGiftCode(' gf7d f5d4 3414 '), 'GF7DF5D43414');
  assert.equal(isGiftCode('GF7DF5D43414'), true);
  assert.equal(isGiftCode('VERANO10'), false);
});
test('giftCouponError', () => {
  const ok = { code: 'GFED1B5F91C0', type: 'absolute', value: '250000.00', valid: true, used: 0, max_uses: 1, start_date: null, end_date: null };
  assert.equal(giftCouponError(ok, '2026-12-09'), null);
  assert.equal(giftCouponError(null, '2026-12-09'), 'No existe una gift card con ese código');
  assert.equal(giftCouponError({ ...ok, type: 'percentage' }, '2026-12-09'), 'No es una gift card');
  assert.equal(giftCouponError({ ...ok, valid: false }, '2026-12-09'), 'Esta gift card ya fue usada o está desactivada');
  assert.equal(giftCouponError({ ...ok, used: 1 }, '2026-12-09'), 'Esta gift card ya fue usada o está desactivada');
  assert.equal(giftCouponError({ ...ok, end_date: '2026-12-08' }, '2026-12-09'), 'Esta gift card está vencida');
  assert.equal(giftCouponError({ ...ok, start_date: '2026-12-10' }, '2026-12-09'), 'Esta gift card todavía no está vigente');
  assert.equal(giftAmountOf(ok), 250000);
});
test('pickGiftProduct por precio con IVA', () => {
  const ps = [{ id: 7, default_code: 'GFT014AN', lst_price: 206611.57 }, { id: 8, default_code: 'GFT008AR', lst_price: 82644.63 }];
  assert.deepEqual(pickGiftProduct(ps, 250000), { productId: 7, sku: 'GFT014AN' });
  assert.equal(pickGiftProduct(ps, 123456), null);
});
test('assignGiftsToGroups: cada gift entera al pedido con más lugar', () => {
  const m = assignGiftsToGroups([{ group: 'local', amount: 20000 }, { group: 'rolon', amount: 200000 }], [{ code: 'GFA', amount: 100000 }]);
  assert.deepEqual(m.get('rolon'), ['GFA']);
  assert.deepEqual(m.get('local') ?? [], []);
  assert.throws(() => assignGiftsToGroups([{ group: 'local', amount: 60000 }, { group: 'rolon', amount: 60000 }], [{ code: 'GFA', amount: 100000 }]), /no entra en ningún pedido/);
});
test('giftOdooLine', () => {
  assert.deepEqual(giftOdooLine({ code: 'GFED1B5F91C0', amount: 250000, productId: 7 }),
    { productId: 7, qty: -1, unitPrice: 206611.57, discountPct: 0, name: 'GIFT CARD GFED1B5F91C0' });
});
```

- [ ] **Step 2:** `node --test test/posGiftCards.test.mjs` → FAIL (no existe el módulo).
- [ ] **Step 3: Implementar `posGiftCards.mjs`.** Usa `round2`, `withIva`, `netOfIva` de `posPricing.mjs`. Algoritmo de `assignGiftsToGroups`: ordenar las gifts de mayor a menor monto; para cada una, el grupo con más lugar (`amount − lo ya asignado`); si ese lugar es `< amount − 0.01`, tirar el error.
- [ ] **Step 4:** el mismo comando → PASS.
- [ ] **Step 5: Commit** `feat(gift): lógica pura de gift cards` (repo Reportes).

---

### Task 2: Totales con gift cards

**Files:**
- Modify: `Reportes/backend/posPricing.mjs` (`computeTotals`, ~l.88)
- Test: `Reportes/backend/test/posPricing.test.mjs`

**Interfaces:**
- Produces: `computeTotals({ ..., giftValue = 0 })`. Con `giftValue === 0`, el resultado es idéntico al de hoy (sin campos nuevos). Con `giftValue > 0` devuelve también `giftValue` y `collect`, y tira `Error('Las gift cards suman $X y la compra $Y: agregá productos o quitá una gift card')` si `giftValue > total + 0.001`.

- [ ] **Step 1: Write the failing tests**

```js
test('gift: 15 % solo sobre la diferencia', () => {
  const t = computeTotals({ lines: [{ qty: 1, basePrice: 150000 }], payments: [{ methodId: 'efectivo' }], methodsById, giftValue: 100000 });
  assert.equal(t.paymentDiscount, 7500);
  assert.equal(t.total, 142500);
  assert.equal(t.giftValue, 100000);
  assert.equal(t.collect, 42500);
});
test('gift que cubre todo: collect 0 sin descuento', () => {
  const t = computeTotals({ lines: [{ qty: 1, basePrice: 100000 }], payments: [], methodsById, giftValue: 100000 });
  assert.equal(t.paymentDiscount, 0);
  assert.equal(t.collect, 0);
});
test('gift mayor que la compra: error', () => {
  assert.throws(() => computeTotals({ lines: [{ qty: 1, basePrice: 70000 }], payments: [], methodsById, giftValue: 100000 }), /agregá productos o quitá una gift card/);
});
test('gift puede cubrir parte del envío', () => {
  const t = computeTotals({ lines: [{ qty: 1, basePrice: 90000 }], payments: [], methodsById, giftValue: 100000, shippingAmount: 15000 });
  assert.equal(t.collect, 5000);
});
```

- [ ] **Step 2:** `node --test test/posPricing.test.mjs` → FAIL los nuevos; los existentes siguen pasando.
- [ ] **Step 3: Implementar.** Con `giftValue > 0`, mismo cálculo que `computeExchangeTotals`, con `back = giftValue`: `difference`, `paymentDiscount`, `extraAmount`, `lineDiscountPct = round2(100 * (paymentDiscount + extraAmount) / products)`, `goods`, `total = goods + shipping + homeService`, `collect = round2(total − giftValue)`. `extraDiscount` y `subtotal` igual que en el cambio. Con `giftValue === 0`, el camino actual sin tocar.
- [ ] **Step 4:** PASS, y `npm test` verde.
- [ ] **Step 5: Commit** `feat(gift): totales con gift cards (descuentos sobre la diferencia)`.

---

### Task 3: Tiendanube + reserva + cargar y quitar en la orden

**Files:**
- Modify: `Reportes/backend/tiendanube.mjs` (agregar escritura y cupones)
- Modify: `Reportes/backend/posOdoo.mjs` (agregar `findGiftCardProducts`)
- Create: `Reportes/backend/posGiftCardsService.mjs`
- Modify: `Reportes/backend/posRoutes.mjs` (dos rutas)
- Test: `Reportes/backend/test/posGiftCardsService.test.mjs`, `test/posRoutes.test.mjs`

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - `tiendanube.findCouponByCode(code, req = request) -> coupon|null`. Usar `GET /coupons?q=<code>` y quedarse con el que tenga `code` exactamente igual. Antes de codear, verificar con una llamada **GET** real (token del `.env` del servicio en Railway o uno vigente) que el filtro funcione. Si no funciona, paginar `/coupons` filtrando por prefijo `GF`.
  - `tiendanube.setCouponValid(couponId, valid: boolean, write = writeRequest) -> void`: `PUT /coupons/{id}` con body `{ valid }`. `writeRequest(url, method, body)` es nuevo y maneja el 429 igual que `request`.
  - `posOdoo.findGiftCardProducts() -> {id, default_code, lst_price}[]` (search_read en `product.product`, `default_code =like 'GFT%'`, `active = true`).
  - Colección `pos_gift_cards`, doc id = código: `{ code, couponId, amount, orderId, orderNumber, state: 'reservado'|'desactivado'|'usado', updatedAt }`.
  - En la orden: `giftCards: [{ code, couponId, amount, productId, sku }]`.
  - `addGiftCard(orderId, user, rawCode, deps) -> order` y `removeGiftCard(orderId, user, code, deps) -> order`. `deps = { findCouponByCode, findGiftCardProducts, today }` para tests.
  - Rutas (`...cajas`): `POST /orders/:id/gift-cards` `{ code }` y `DELETE /orders/:id/gift-cards/:code`. Las dos devuelven lo mismo que `GET /orders/:id` (`{ order, preview }`).

- [ ] **Step 1: Write the failing tests** (Firestore falso, como en los tests de `posOrders`/`posCredits`)
  - `addGiftCard` con cupón válido → la orden tiene `giftCards[0] = { code, couponId, amount: 250000, productId: 7, sku: 'GFT014AN' }` y existe `pos_gift_cards/<code>` con `state: 'reservado'`, `orderId`.
  - El mismo código en otra orden → `/está en otra venta/` (texto: `'Esta gift card está en otra venta (<orderNumber>)'`).
  - Cargarlo dos veces en la misma orden → `/ya está cargada/`.
  - Código con formato inválido → `'El código no es de una gift card'`, sin llamar a Tiendanube.
  - Sin SKU para el monto → `/No hay SKU de gift card para \$/`.
  - Orden Directorio, con `returnLines` o con un status que no sea `pendiente`/`error` → error, sin reservar.
  - `removeGiftCard` → la saca de la orden y borra la reserva. Si `state !== 'reservado'` → error `'Esta gift card ya se desactivó: anulá la venta'`.
- [ ] **Step 2:** `node --test test/posGiftCardsService.test.mjs` → FAIL.
- [ ] **Step 3: Implementar.** Tiendanube y Odoo se consultan **fuera** de la transacción. Adentro de la transacción: releer la orden y la reserva, y escribir las dos.
- [ ] **Step 4:** PASS. Agregar en `posRoutes.test.mjs` que las rutas existen y piden rol caja, siguiendo el patrón del archivo.
- [ ] **Step 5: Commit** `feat(gift): validar y reservar gift cards en la orden`.

---

### Task 4: Precio, preview y reclamo con gift cards

**Files:**
- Modify: `Reportes/backend/posOrders.mjs` (`priceOrder` ~l.121, `claimPricing` ~l.143, `claimOrderForConfirm` ~l.642, `updateDraft` si cambia `priceList`)
- Test: `Reportes/backend/test/posOrders.test.mjs`

**Interfaces:**
- Consumes: Task 1 `giftTotal`, Task 2 `computeTotals({ giftValue })`.
- Produces: `priceOrder` pasa `giftValue: giftTotal(order.giftCards ?? [])`. `claimPricing`: si `collectOf(totals) === 0` con gifts, devuelve `payments: []`. El monto del saldo a favor usa `collectOf(totals)` (ya es así con `saldoAmount`).

- [ ] **Step 1: Write the failing tests**
  - `priceOrder` con `giftCards: [{ amount: 100000 }]` y una línea de $150.000 en efectivo → `totals.collect === 42500`.
  - `priceOrder` con gift > compra → tira error (el `GET /orders/:id` ya lo pone en `preview.error`).
  - `claimPricing` con gift que cubre todo y sin pagos → `payments: []`, sin error de pago.
  - `claimOrderForConfirm` (o la validación pura que extraigas, p. ej. `giftCardErrors(order, invoiceMode)`) rechaza gift con Directorio (`'Las ventas a Directorio no admiten gift card'`), venta interna (`'Las ventas internas no admiten gift card'`) y cambio (`'Un cambio no admite gift card'`).
  - Saldo a favor + gift: compra $150.000, gift $100.000, pago único con saldo → `saldoAmount === collect`.
- [ ] **Step 2:** `node --test test/posOrders.test.mjs` → FAIL.
- [ ] **Step 3: Implementar.** `giftCardErrors` se suma a `errors` en `claimOrderForConfirm`, antes de `claimPricing`. `setPriceList` a `directorio` con gifts cargadas → error `'Quitá las gift cards antes de pasar a Directorio'`.
- [ ] **Step 4:** PASS, y `npm test` verde.
- [ ] **Step 5: Commit** `feat(gift): totales, preview y reclamo con gift cards`.

---

### Task 5: Desactivar en Tiendanube y mandar a Odoo

**Files:**
- Modify: `Reportes/backend/posGiftCardsService.mjs` (pasos de confirmación)
- Modify: `Reportes/backend/posConfirm.mjs` (`claimAndConfirmPos` ~l.573, `confirmPosOrder` ~l.198)
- Modify: `Reportes/backend/posOdoo.mjs` (`planOdooOrders` ~l.188)
- Test: `test/posGiftCardsService.test.mjs`, `test/posOdoo.test.mjs`, `test/posConfirm.test.mjs`

**Interfaces:**
- Consumes: Task 1 `assignGiftsToGroups`, `giftOdooLine`; Task 3 `findCouponByCode`, `setCouponValid`, la reserva.
- Produces:
  - `deactivateGiftCards(order, deps) -> void`. Para cada gift de la orden: si la reserva ya está en `desactivado` y es de esta orden, se saltea. Si no, revalida con `giftCouponError`, llama a `setCouponValid(couponId, false)` y pasa la reserva a `desactivado`. Si algo falla, reactiva (`setCouponValid(id, true)` y reserva a `reservado`) las que desactivó **en este mismo intento**, y tira `Error('No se pudo desactivar la gift card <code> en Tiendanube: <motivo>. La venta no se confirmó')`.
  - `planOdooOrders({ ..., giftCards = [] })`: después del envío y la subida, calcula el monto de cada grupo (`Σ qty·basePrice·(1 − lineDiscountPct/100)` + envío/subida si es el `target`). Con `assignGiftsToGroups` agrega `giftOdooLine` al final de cada grupo.
  - Al terminar `markOrderConfirmed`, las reservas de la orden pasan a `usado`.

- [ ] **Step 1: Write the failing tests**
  - `planOdooOrders` con local $20.000, rolón $200.000 y gift $100.000 → solo el grupo `rolon` tiene la línea `{ qty: -1, unitPrice: 82644.63, discountPct: 0, name: 'GIFT CARD GF…' }`, y queda última.
  - `deactivateGiftCards` con dos gifts y `setCouponValid` que falla en la segunda → la primera se reactiva (`setCouponValid(id1, true)`), se tira el error y las dos reservas quedan en `reservado`.
  - Reintento: la reserva está en `desactivado` y el cupón en Tiendanube tiene `valid: false` → no hay error y no se llama a `setCouponValid`.
  - `claimAndConfirmPos`: si `deactivateGiftCards` tira, no se llama a `createSaleOrder`, la orden queda `error` con el mensaje y `err.stage === 'giftcards'`.
  - `pairOdooLineIds` sigue funcionando con las líneas de gift al final (Odoo devuelve más ids que líneas activas).
- [ ] **Step 2:** correr los tres archivos de test → FAIL.
- [ ] **Step 3: Implementar.** En `claimAndConfirmPos`, después del reclamo y antes de `loadCtx`/`confirmPosOrder`: `if (order.giftCards?.length) await deps.deactivateGiftCards(order)`. `confirmPosOrder` pasa `giftCards: order.giftCards` a las dos llamadas de `planOdooOrders`. `defaultDeps()` suma `deactivateGiftCards`. Las gifts no generan pagos (`planInvoicePayments` no cambia): la factura queda por `total − gifts` y los pagos cubren eso.
- [ ] **Step 4:** PASS, y `npm test` verde.
- [ ] **Step 5: Commit** `feat(gift): desactivar en Tiendanube al confirmar y línea GFT en Odoo`.

---

### Task 6: Liberar y reactivar al anular o descartar

**Files:**
- Modify: `Reportes/backend/posOrders.mjs` (`markOrderAnnulled` ~l.784, `discardCart` ~l.444)
- Modify: `Reportes/backend/posGiftCardsService.mjs`
- Test: `test/posGiftCardsService.test.mjs`

**Interfaces:**
- Produces: `releaseGiftCards(order, deps) -> { warnings: string[] }`. Por cada reserva de la orden: si está en `desactivado` o `usado`, llama a `setCouponValid(id, true)`; después borra la reserva. Nunca tira: si Tiendanube falla, devuelve el aviso `'No se pudo reactivar <code> en Tiendanube: reactivala a mano'` y la reserva queda.
- Se llama después de que la transacción de `markOrderAnnulled`/`discardCart` hizo commit. Los avisos se guardan con `setOrderWarning`. Las ventas facturadas no llegan acá: ya las frena `annulPosOrder`.

- [ ] **Step 1: Write the failing tests:** se anula una orden `error` con una gift `desactivado` → `setCouponValid(id, true)` y la reserva se borra. Una gift `reservado` → no se llama a Tiendanube y la reserva se borra. Tiendanube falla → aviso y la reserva queda.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS, y `npm test` verde.
- [ ] **Step 5: Commit** `feat(gift): reactivar gift cards al anular`.

---

### Task 7: Front — cargar gift cards en el cobro, totales y recibo

**Files:**
- Create: `client/src/pages/caja/GiftCardBox.jsx`
- Modify: `client/src/pages/caja/PaymentBox.jsx` (bloque nuevo, desglose ~l.370, `noPayment` ~l.107, total ~l.393)
- Modify: `client/src/pages/caja/OrderDetail.jsx` (pasar handlers, refrescar con la respuesta)
- Modify: `client/src/lib/printing.js` (`saleReceiptHtml`)

**Interfaces:**
- Consumes: rutas de Task 3 (`api('/orders/:id/gift-cards', { method: 'POST', body: { code } })`, `DELETE …/:code`), y `totals.giftValue` / `totals.collect` de Task 2.
- Produces: `GiftCardBox({ giftCards, editable, busy, onAdd(code) -> Promise, onRemove(code) -> Promise })`.

- [ ] **Step 1:** `GiftCardBox`: input "Código de gift card" + botón "Validar". Muestra el error que devuelve la API debajo del input. Lista `GF… — $X` con botón "Quitar" (deshabilitado si `!editable`). Va arriba de los medios de pago y se oculta con Directorio o en un cambio.
- [ ] **Step 2:** En el desglose de `PaymentBox` (venta común), después de envío/subida: fila `Gift cards − $X` si `totals.giftValue > 0`. El total del pie muestra `A cobrar` = `totals.collect` cuando hay gifts. `noPayment` también es verdadero si `totals.giftValue > 0 && due === 0`. Con gifts, el texto del descuento por medio de pago dice "(X % sobre la diferencia)".
- [ ] **Step 3:** Recibo: fila `Gift card <code>  − $X` por gift, y el total pasa a "A pagar" = `collect`.
- [ ] **Step 4: Verificar en el navegador** (skill `run`): backend local con `ODOO_WRITES=dry`, y Tiendanube con un cupón de prueba creado a mano por Joaquín (pedirlo, no crearlo). Casos: cargar un código válido, uno inválido, el mismo código en otra venta, gift > compra (el botón Confirmar queda bloqueado por `preview.error`) y quitar una gift.
- [ ] **Step 5: Commit** (repo punto-venta) `feat(caja): gift cards en el cobro`.

---

### Task 8: Cierre

- [ ] Confirmar en Railway (servicio unificado) que el token de Tiendanube puede escribir cupones: un `PUT` sobre un cupón de prueba con `valid` igual al que ya tiene, después de pedirle el OK a Joaquín.
- [ ] Marcar en el backlog (`docs/superpowers/backlog/2026-10-26-reunion-punto-venta.md`) la parte de cobro de "Gift card como SKU" como hecha, y dejar abierta la venta de gift cards en el local.
- [ ] Mergear las ramas a `main` en los dos repos, como en las features anteriores. El deploy lo hace Joaquín.
