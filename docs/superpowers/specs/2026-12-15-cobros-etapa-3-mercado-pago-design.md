# Cobros etapa 3: cruce con Mercado Pago y conciliación automática en Odoo — diseño

Fecha: 2026-12-15. Decidido con Joaquín (reunión con administración). Base: `docs/cobros/propuesta-cobros-v4.html` (secciones 3 y 7) y `docs/cobros/README.md`.

## Para qué

Hoy cada cobro con Mercado Pago de los locales entra a Odoo al confirmar la venta (diario 35 Mercado Pago, cuenta 1.1.1.02.002 *Recibos pendientes*, memo `BL-0019 · Tarjeta crédito · op <n>`). Nancy importa todos los días el extracto completo de Mercado Pago y después ella o María Fernández concilian **a mano, una por una**, cada línea `Cobro <id>` contra el recibo pendiente. Además nadie verifica que una transferencia haya entrado de verdad.

La etapa 3 hace dos cosas:

1. **Verificar**: el POS confirma con la API de Mercado Pago que cada cobro existe (posnet y transferencias) y sabe a qué pago de Mercado Pago (`id`) corresponde.
2. **Conciliar solo**: cuando la línea `Cobro <id>` aparece en el extracto importado, el POS la concilia en Odoo contra el recibo de la venta, igual que hoy se hace a mano. Administración solo ve lo dudoso.

## Cómo es hoy (relevado en Odoo el 2026-12-15, solo lectura)

- Diario 35 "Mercado Pago" (MPAGO, banco, cuenta 307 *1.1.1.02.015 Mercado Pago*). El extracto lo crea Nancy (create_uid Nancy Pelayo), un extracto por día ("Mercado Pago 14-12-2026").
- Cada cobro es una línea `payment_ref = "Cobro 194220767489"` (el número es el `id` del pago en la API: `GET /v1/payments/194220767489`). En diciembre: 392 líneas `Cobro`, todas conciliadas a mano.
- Asiento de una línea conciliada: débito 307 Mercado Pago / crédito 301 Recibos pendientes, y la línea 301 tiene `full_reconcile_id` con la línea 301 del cobro (`account.payment` del diario 35, hoy creado por la web, "Public user"). A veces hay una tercera línea de $0,01 a 141 *4.2.1.01.030 Ajuste por redondeo*.
- Comisiones, intereses, retenciones e impuestos van como otras líneas del mismo extracto ("Costo de Mercado Pago", "Retención…"); no son de este trabajo.
- Las transferencias de los locales entran al **alias de Mercado Pago**. Hasta hoy el POS las registraba en el diario 7 Banco Galicia por un default equivocado; corregido el 2026-12-15 (Reportes `2bca8aa`: `DEFAULT_PAYMENT_JOURNALS.transferencia = 35`).
- Token de Mercado Pago: variable `MP_ACCESS_TOKEN` ya cargada en Railway (servicio reportes-altorancho). No está en el `.env` local.

## Decisiones tomadas

1. **Transferencia — opción C (mixta)**: al cargar la transferencia en la caja el POS la busca en Mercado Pago en el momento. Si la encuentra queda **verificada**. Si no, el cajero puede confirmar igual y queda **pendiente de acreditación**. No es frecuente.
2. **Seguir buscando sola**: una pendiente se vuelve a buscar cada 15 minutos; si entra horas después o al día siguiente, se marca verificada sola.
3. **Plazo**: si a los 3 días hábiles no apareció, pasa a rojo para administración, con el teléfono del cliente.
4. **No se entrega sin la transferencia acreditada** (bajada de línea de la empresa). En general estas ventas son retiro otro día o envío.
5. **Pago en dos transferencias**: se pueden cargar varias transferencias en la misma venta, cada una con su monto.
6. **Conciliación**: lo seguro se concilia solo en Odoo, sin aprobación; administración ve en el POS solo lo dudoso.
7. **Transferencias al diario 35** (hecho, ver arriba).
8. **Transferencia de otro CUIT o sin CUIT** (paga el marido, la empresa, o Mercado Pago no trae el pagador): si hay una sola transferencia aprobada con ese monto exacto en la ventana, queda **dudosa** y administración la asigna con un clic. Nunca se verifica sola.
9. **Aviso a logística**: mientras una transferencia de la venta no está verificada (pendiente, dudosa o no encontrada), el POS escribe en los remitos de Odoo de la venta "TRANSFERENCIA PENDIENTE – NO ENTREGAR" y lo saca solo cuando se verifica.
10. **Prueba técnica**: una venta chica real en Belgrano pagada con una transferencia de Joaquín al alias; al día siguiente, con el extracto importado, el POS la concilia y se revisa el asiento con administración; después se anula con nota de crédito (como las pruebas de gift cards).

## Objetivos

- Cada cobro de Mercado Pago de una venta del POS (débito, crédito, QR del posnet, transferencia) queda ligado a su pago de Mercado Pago (`mpPaymentId`).
- Su línea `Cobro <id>` del extracto queda conciliada en Odoo contra el recibo de la venta sin intervención humana cuando el cruce es seguro.
- Administración tiene una pantalla con lo que no cerró: dudoso, no encontrado, y movimientos del posnet de un local sin venta en el POS.
- El cajero ve en la venta si la transferencia está verificada o pendiente.

## No objetivos

- Comisiones, intereses, retenciones e impuestos del extracto: siguen como hoy.
- Cobros de la web, Pagonube, mayorista y feria: el POS no los toca.
- Banco Galicia, GoCuotas (diario 47) y efectivo: fuera.
- Posnet integrado (que el POS mande el monto al posnet): etapa 4.
- Importar el extracto: lo sigue haciendo Nancy.

## Anti-objetivos (sería un fracaso aunque funcione)

- **Conciliar una línea del extracto que no es de una venta del POS** (la cuenta es compartida con web y mayorista). Solo se concilian líneas `Cobro <id>` cuyo `id` quedó ligado a un cobro del POS.
- **Duplicar plata**: el POS nunca crea líneas de extracto ni movimientos en la cuenta 307 fuera de la conciliación.
- **Conciliar con dudas**: si hay más de un candidato, o el monto no coincide (más allá de $0,01), no se concilia: va a administración.
- **Frenar la venta** porque Mercado Pago o Odoo no responden: el cruce falla en silencio y se reintenta; la venta sigue.
- Pisar lo que ya concilió administración a mano: si la línea ya está conciliada, el POS la da por cerrada y no la toca.

## Enfoques considerados

- **Elegido — conciliar contra el extracto que importa Nancy**: el POS liga cada cobro a su `id` de Mercado Pago con la API y, cuando la línea `Cobro <id>` aparece importada en el diario 35, la concilia contra el recibo de la venta (lo mismo que hoy se hace a mano). No cambia el trabajo de Nancy ni duplica plata. Costo: la conciliación llega cuando se importa el extracto (al día siguiente); la verificación sí es inmediata.
- Descartado — el POS crea los movimientos de Mercado Pago: duplicaría la plata con el extracto completo que importa Nancy, salvo cambiar su importación (ya descartado en la propuesta v4).
- Descartado — cobro directo a la cuenta Mercado Pago (como el efectivo de la etapa 1): mismo problema de duplicado.

## Diseño

### 1. Estado de cada cobro de Mercado Pago

Cada pago de la venta con medio de Mercado Pago (diario 35: débito, crédito, transferencia) lleva un bloque `mp`:

- `status`: `verificado` | `pendiente` (transferencia aún no encontrada) | `dudoso` (varios candidatos o monto distinto) | `no_encontrado` (venció el plazo o posnet sin movimiento) | `conciliado` (la línea del extracto quedó conciliada en Odoo).
- `paymentId`: id de Mercado Pago (cuando se sabe).
- `candidates`: ids candidatos cuando es dudoso.
- `checkedAt`, `deadline` (3 días hábiles desde la venta, solo transferencias), `resolvedBy` (si lo eligió administración).

### 2. Cruce con la API de Mercado Pago

Fuente: `GET /v1/payments/{id}` y `GET /v1/payments/search` (máx. 50 por página). Solo pagos `status = approved`.

- **Posnet (débito, crédito, QR)**: el n° de operación del ticket es el `id` del pago. Si el cajero lo cargó: `GET /v1/payments/{op}` y se verifica que el monto coincida y que `store_id` sea el del local (tabla del README: Las Lomas 47430197, Belgrano 72892788, Alcorta 83180306). Si no lo cargó o no coincide: candidatos del mismo `store_id`, mismo monto, creados cerca de la hora de confirmación. Uno solo → verificado; varios → dudoso; ninguno → se reintenta y, pasado el día, no encontrado.
- **Transferencia**: pagos `operation_type = account_fund` con el monto de la línea, cuyo CUIT/CUIL del pagador coincide con el documento del cliente (CUIT completo, o DNI contenido en el CUIT/CUIL), desde poco antes de la venta. Uno solo → verificado; varios → dudoso; ninguno → pendiente. Si no hay ninguno por CUIT pero hay exactamente uno con ese monto de otro pagador o sin pagador → dudoso (decisión 8). Si el cajero cargó un n° y es un `id` válido de Mercado Pago con ese monto, alcanza (cubre que transfiera otra persona).
- Un `id` de Mercado Pago se liga a un solo cobro del POS: un pago ya ligado no es candidato de otro.

### 3. En la caja

- Al cargar una transferencia (y al confirmar) el POS consulta en el momento y muestra "Verificada" o "No la encontramos todavía".
- Si no está, el cajero puede confirmar igual: queda **pendiente de acreditación**. En ese caso no se puede elegir "Se lo lleva ahora" en ninguna línea (la empresa no entrega sin la transferencia).
- Se pueden cargar varias transferencias en la misma venta, cada una con su monto (hoy el POS no deja repetir un medio: `validatePayments` lo rechaza y `odooPayments` usa `methodId:detailId` como clave; ambas cosas cambian para transferencia). Cada transferencia se registra en Odoo como un cobro aparte.
- El n° de operación de la transferencia pasa a ser opcional: el POS la encuentra por CUIT y monto. (Decisión mía: el comprobante del banco del cliente no trae el id de Mercado Pago.)
- La venta muestra el estado de sus cobros de Mercado Pago; en la caja del día se ven las transferencias pendientes del local.
- Mientras haya una transferencia sin verificar, los remitos de Odoo de la venta llevan "TRANSFERENCIA PENDIENTE – NO ENTREGAR" (decisión 9); la tarea programada lo saca al verificarse.

### 4. Tarea programada (cada 15 minutos, en el backend de Reportes)

1. **Buscar**: para cada cobro `pendiente` (o posnet sin verificar) vuelve a hacer el cruce del punto 2. Si vence el plazo → `no_encontrado`.
2. **Conciliar**: para cada cobro `verificado` con `paymentId`, busca en el diario 35 la línea de extracto `payment_ref = "Cobro <paymentId>"`.
   - No está → espera (Nancy no importó todavía).
   - Ya conciliada → `conciliado` (lo hizo alguien a mano).
   - Sin conciliar y el monto coincide con el recibo del POS (diferencia ≤ $0,01, a 141 Ajuste por redondeo como hoy) → la concilia contra la línea 301 del `account.payment` del cobro y queda `conciliado`.
   - Monto distinto → `dudoso`.
3. Todo error se registra y se reintenta en la próxima vuelta; nunca frena nada.

### 5. Pantalla de administración "Mercado Pago"

Lista por local y fecha:

- **Dudosos**: venta, cobro y candidatos (monto, hora, pagador); administración elige uno y queda verificado (se concilia en la próxima vuelta).
- **No encontrados (rojo)**: transferencias vencidas y cobros de posnet sin movimiento, con el cliente y su teléfono. Administración puede ligar un id a mano o marcarlo como resuelto con motivo.
- **Sobrantes del posnet**: pagos aprobados del `store_id` de un local sin cobro del POS ligado (informativo).

### 6. Prueba técnica (primera tarea, bloqueante)

Conciliar por API una línea de extracto del diario 35 contra un recibo en Recibos pendientes en el Odoo 16 de producción (no hay Odoo de prueba), con la venta de prueba de la decisión 10 y permiso explícito de Joaquín en el momento de escribir. Debe dejar el mismo asiento que la conciliación manual (307 / 301 con `full_reconcile_id`). Si no se puede por API, se vuelve a diseñar la parte de conciliación (la verificación sigue sirviendo sola).

### 7. Otros casos (decisiones mías, a confirmar al leer)

- **Cliente identificado**: toda venta ya exige DNI/CUIT, teléfono y email (`validateCustomer`), así que el cruce por CUIT y el aviso con teléfono siempre tienen datos.
- **Tolerancia de monto**: se compara el monto de Mercado Pago contra el cobro de la venta en el POS. El cobro en Odoo puede diferir hasta $1 porque `payInvoiceStep` ya absorbe redondeo y lo topea al saldo de la factura: hasta $1 de diferencia se concilia con la diferencia a 141 Ajuste por redondeo; más de $1 → dudoso.
- **Ventas anuladas o devueltas**: si el cobro de Odoo está cancelado (venta anulada), el cobro sale del cruce y su línea `Cobro` no se toca. Si el pago figura `refunded`/`cancelled` en Mercado Pago, no se concilia y va a administración como "devuelto en Mercado Pago".
- **Id del cobro en Odoo**: hoy `odooPayments` guarda `{journalId, amount}`; se agrega el id del `account.payment` para llegar a su línea 301.

## Lo que queda al que lo construye

- Cómo conciliar la línea de extracto por API en Odoo 16 (sale de la prueba técnica).
- Ventana de tiempo exacta para candidatos de posnet y de transferencia.
- Cálculo de días hábiles (feriados: alcanza con lunes a viernes).
- Dónde guardar el bloque `mp` (en el pago de la orden en Firestore) y cómo indexar los pendientes para la tarea.
- Límite de llamadas a la API de Mercado Pago (cachear búsquedas por ventana de tiempo).
- Si el medio "Transferencia" guardado en Firestore tiene `operation` (hoy el documento guardado no lo tiene): revisarlo al hacerlo opcional.
