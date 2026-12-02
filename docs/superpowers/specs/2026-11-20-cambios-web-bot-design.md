# Cambios y devoluciones web gestionados por el bot — Diseño

Fecha: 2026-11-20 · Estado: borrador para aprobación

Repos involucrados:
- **Backend:** `../Reportes/backend` (módulos `pos*.mjs`, Firestore + Odoo). Acá vive todo lo nuevo de negocio.
- **Front POS:** `punto-venta-altorancho/client` (panel admin).
- **Bot:** `DEV-PERSONAL/BOTS/BOT-ALTORANCHO` (WhatsApp/Instagram, Claude + Tienda Nube + Odoo). En producción.

Rama en los tres: `feature/cambios-web`.

---

## 1. Por qué

Hoy los cambios y devoluciones de compras web se hacen a mano:

1. El cliente llena un Google Form.
2. Mili lo contacta y le pide información y fotos o video.
3. Mili busca en Tienda Nube los datos del cliente y el SKU.
4. Mili carga en Odoo un pedido nuevo con notas, fotos, videos y la etiqueta "cambio".
5. Mili le pasa al cliente el número de pedido y el rango de fechas de la visita. Para el interior, además genera en Odoo la etiqueta de envío de vuelta y se la manda.

Es lento, depende de una sola persona, y el stock que vuelve no queda registrado con un criterio uniforme. El equipo marcó el stock como lo más importante.

Queremos tres cosas:
- Que el bot haga solo la recepción: identificar el pedido, clasificar el caso, mandar la política, juntar la evidencia y la logística.
- Que todo quede en un módulo **"Cambios web"** del panel admin del punto de venta, **pendiente de aprobación humana**.
- Que lo que viene después (pedido nuevo, devolución de stock con destino, reintegro pendiente) use la lógica de cambios que ya tiene el punto de venta.

## 2. Objetivos, no-objetivos y anti-objetivos

**Objetivos**
- El bot gestiona de punta a punta la conversación de un cambio o una devolución y crea la solicitud.
- Mili puede **aprobar, editar, rechazar y cargar solicitudes a mano**, por ejemplo las que entran por teléfono o por mail.
- Al aprobar se generan los documentos en Odoo. Cuando el producto vuelve físicamente, se registra la devolución de stock al destino que corresponde.
- El cliente recibe por el bot cada novedad: en revisión, aprobado con número de pedido y fechas, rechazado con motivo, y etiqueta para el interior.

**No-objetivos**
- **El sistema nunca devuelve plata.** El reintegro queda "pendiente" en el panel, facturación lo procesa por el medio de pago original y lo marca como hecho.
- Los casos que el cliente resuelve **en el local** (Lomas o Belgrano) quedan afuera del módulo web. Los gestiona el local con el flujo de cambios que ya existe en el punto de venta. El bot solo da direcciones y horarios.
- Vales o saldo a favor usables en la web.
- Cobro automático de diferencias o del envío dentro de la conversación. Queda para una fase 2 con link de Mercado Pago.

**Anti-objetivos** (aunque funcione, sería un fracaso)
- Que durante el desarrollo se le mande algo a un cliente real o se escriba en el Odoo o el Firestore de producción.
- Que el bot apruebe, prometa o confirme un cambio sin que un humano lo haya aprobado.
- Duplicar en el bot o en el módulo nuevo la lógica de valuación y devolución del punto de venta.
- Romper o cambiar el comportamiento del bot en producción antes de activarlo a propósito.

## 3. Reglas de negocio (definidas por el equipo)

| Caso | Logística de vuelta | Envío a cargo de | Final |
|---|---|---|---|
| Cambio por **falla** | Retiro a domicilio con logística propia. Algunos casos, como los inalámbricos de CABA, se **derivan al local de Belgrano** | Alto Rancho | Producto nuevo en 2 a 6 días hábiles |
| Cambio por **disconformidad** | Logística propia pagada por el cliente, o en el local (queda afuera) | Cliente | Producto nuevo en 2 a 6 días hábiles |
| Devolución por **falla** | Retiro con logística propia | Alto Rancho | Reintegro por el medio de pago original (lo hace facturación) |
| Devolución por **disconformidad** | El cliente lo manda, paga logística propia, o va al local (queda afuera) | Cliente | Reintegro por el medio de pago original (lo hace facturación) |

- **Interior:** la etiqueta de envío de vuelta se genera **en Odoo**. En v1 la genera Mili y la sube al módulo (ver §8).
- **Plazo:** 30 días hábiles desde la compra. Política: https://altorancho.com/politica-de-cambio-y-devolucion/. Fuera de plazo se marca, no se bloquea; decide Mili, igual que `late` en el punto de venta.
- **Producto del cambio:** puede ser otro producto con diferencia de precio, **igual que en el punto de venta hoy**.
- **Tipos:** falla y disconformidad tienen políticas distintas, y el bot manda la que corresponde. En falla, las fotos o el video son obligatorios.

## 3b. Relevamiento en Odoo (2026-05-20 a 2026-11-20, solo lectura)

**Volumen**
- 589 pedidos con la etiqueta Cambio, unos **100 por mes** y en aumento (119 en octubre).
- Mili cargó 506. El almacén E Commerce tiene 502 y Mayorista 73; Mayorista queda fuera del alcance.
- Casi siempre es **un producto por pedido**: 450 de 502.

**Motivos (notas cortas)**
- La gran mayoría son **fallas**: rotura (77), falla o defecto de fabricación (≈66), rayada o marcada, no prende, pintura, golpe.
- **Disconformidad** aparece en menos del 5% de los casos.
- Además de los motivos se repiten estas notas:
  - Origen del producto: `IMPORTADO`/`NACIONAL`/`PROVEEDOR`.
  - Tipo de envío: `ENVIO NUESTRO`/`EXTERNO`/`PROPIO`.
  - Retiro: `RETIRO BELGRANO`/`SAN ISIDRO`/`EN LOCAL`.

**Precio**
- El 92% de los pedidos va en $0.
- 42 pedidos tienen monto: son cambios por otro producto ("cambia por", disconformidad) o cobro de envío con el producto `[ENV002EX] ENVIO MENSAJERIA PARTICULAR`.
- Por lo tanto la diferencia y el envío **sí se cargan como líneas con precio** en el mismo pedido.

**Evidencia**
- El 70% de los pedidos tiene adjuntos: 536 jpg, 52 png, 24 mp4 y 38 pdf. Los pdf probablemente son etiquetas.

**Envíos al interior**
- Las notas dicen `ENVIO NUBE` (74), `CORREO` (23) y `OCA` (20).
- Hay que confirmar si la etiqueta de vuelta sale de Envío Nube o de Odoo.

**Devoluciones de stock (`E Commerce: Devoluciones`)**
- 371 en total.
- **Las crea y valida casi siempre el depósito cuando llega el producto** (Lorena 148, Axel 50, Local Belgrano 47, Depósito Las Lomas 35). Mili crea solo 50. La mediana entre creación y validación es de 0 días.
- Destinos: Fall/Stock 189, BL/Stock 57, EC/Stock 40, **LL/Stock 39**, RL/Stock 3.
- **57 devoluciones están pendientes; la más vieja tiene 115 días.** Este es el problema de stock que marcó el equipo.
- 347 cuelgan del pedido TN original y solo 10 del pedido de cambio.

**Notas de crédito web** (diario "Pto.9 Facturas Web")
- Las hace facturación (Nancy, Jair, Camila), no Mili. Esto confirma el no-objetivo de §2.

**Vínculo con el pedido original**
- En Odoo el pedido web se llama `TN` + 10 dígitos (id interno de Tienda Nube). El cliente y Mili usan el **número visible**, de 5 o 6 dígitos.
- Hay que traducir el número visible al id con la API de Tienda Nube (`findOrder` del bot ya lo hace) antes de buscar en Odoo.
- Revisar si el buscador web del punto de venta (`TN${digits}`) tiene el mismo problema.

**No se usan** las RMA de Odoo (1 caso).

## 4. Enfoques considerados

1. **Solicitudes en el backend del punto de venta y el bot como cliente (elegido).** El bot crea solicitudes por una API protegida del backend `Reportes`. El módulo admin las gestiona, y la aprobación reusa `posReturns*`, que ya sabe leer compras web (`sale.order` `TN…`) y devolver stock con destinos. El backend le avisa al bot qué mandarle al cliente.
   - A favor: una sola lógica de negocio, y el panel queda donde lo pidió el equipo.
   - En contra: hay que integrar dos servicios que hoy no se hablan.
2. **Solicitudes y aprobación dentro del bot.** Lo descartamos: duplica la lógica de cambios y deja el panel afuera del punto de venta.
3. **El backend del punto de venta habla directo con WhatsApp.** Lo descartamos: duplica la integración con Meta, las plantillas y la ventana de 24 horas, que ya resuelve el bot.

**Ambiente de pruebas** (elegido: A, más el número de prueba de Meta):
- **A.** Firebase de prueba, lecturas reales de Odoo y Tienda Nube, **escrituras a Odoo simuladas** (se registran en un log y no se ejecutan), bot en modo prueba sin envíos ni tareas automáticas.
- **B.** Igual que A, pero con una base de prueba de Odoo. Es el paso previo a producción, cuando esa base exista.
- El número de WhatsApp de prueba de Meta permite chatear desde teléfonos verificados sin tocar el número real.

## 5. Diseño

### 5.1 Modelo: colección `pos_web_returns`

Un documento por solicitud. Lo escribe solo el backend `Reportes`.

```
{
  number: "CW-000123",            // correlativo con el contador de counters
  status: <ver 5.2>,
  kind: "cambio" | "devolucion",
  reason: "falla" | "disconformidad",
  reasonNote: string,
  channel: "whatsapp" | "instagram" | "manual",
  botConversationId: string|null, // para que el bot sepa a quién avisar
  customer: { name, phone, email, doc, address, zone: "amba"|"interior" },
  purchase: { source: "web", purchaseId /* sale.order id */, ref /* TN#### */, date, late: bool },
  returnLines: [ ... ],           // mismo formato que returnLines del punto de venta, armado en el servidor con resolvePurchaseLine
  newLines: [ ... ],              // solo en cambio: productos nuevos (pueden ser distintos)
  totals: { returnValue, newValue, net },   // calculado con computeExchangeTotals
  evidence: [ { url, kind: "image"|"video", storagePath, uploadedBy } ],
  logistics: {
    mode: "retiro_domicilio" | "envio_cliente" | "logistica_paga_cliente" | "derivado_local",
    payer: "altorancho" | "cliente",
    cost: number|null,
    window: { fromBusinessDays: 2, toBusinessDays: 6 },
    labelUrl: string|null,        // etiqueta de vuelta (interior)
    derivedLocalId: string|null
  },
  money: {
    differenceToCollect: number,  // net > 0
    refundPending: number,        // net < 0 o devolución
    refundDoneAt, refundDoneBy, refundNote
  },
  odoo: { newSaleOrderId, newSaleOrderName, returnSteps /* mismo patrón idempotente que el punto de venta */ },
  rejectReason: string|null,
  history: [ { at, by, action, diff } ],
  createdAt, updatedAt
}
```

### 5.2 Estados

```
borrador ──(bot o Mili completa)──▶ pendiente_aprobacion
pendiente_aprobacion ──▶ rechazada                     (motivo → bot avisa)
pendiente_aprobacion ──▶ derivada_local                (bot avisa dirección; fin)
pendiente_aprobacion ──▶ aprobada                      (crea pedido en Odoo → bot avisa N° y fechas / etiqueta)
aprobada ──▶ recibida                                  (el producto volvió: se elige destino → devolución de stock en Odoo)
recibida ──▶ reintegro_pendiente ──▶ reintegrada       (solo si hay plata a devolver; lo marca facturación)
recibida | reintegrada ──▶ cerrada
```

Editar se puede hasta `aprobada`, sin incluirla. Cada transición queda en `history`.

### 5.3 Qué pasa en Odoo y cuándo

Se reusa el patrón de pasos idempotentes de `posReturnsConfirm.mjs`: se guarda cada paso y, al reintentar, se adopta el documento que ya exista por origin o ref.

**Cómo lo hace Mili hoy** (relevado en Odoo el 2026-11-20, solo lectura, con los pedidos S11587 a S11607):
- **Pedido de cambio:** es un `sale.order` **confirmado**, del almacén **E Commerce (id 24)** y el equipo **Tienda Nube (id 1)**, con la etiqueta **"Cambio" (crm.tag 18)**. Sus líneas de producto van a **$0** y no tiene pedido en Tienda Nube.
  - Al confirmarse genera solo `EC/PICK` y `EC/OUT`, que es el envío del producto nuevo.
  - Las notas van como líneas `line_note`, en este orden:
    1. `IMPORTADO`.
    2. Un motivo corto, por ejemplo "ROTURA".
    3. `ENVIO NUESTRO` o `ENVIO EXTERNO`.
    4. Una nota larga con la descripción del problema, `CAMBIO PEDIDO ORIGINAL <nro>`, el tipo de envío (NUESTRO o NUBE) y el nombre, teléfono y dirección del cliente.
  - Las fotos y videos van como adjuntos de un mensaje del chatter (`mail.message` con `attachment_ids`).
- **Mercadería que vuelve:** se carga una **devolución del `EC/OUT` original** ("Retorno de EC/OUT/…", secuencia `EC/RET`, tipo "E Commerce: Devoluciones", id 167).
  - El destino se elige entre `Fall/Stock`, `RL/Stock`, `EC/Stock` y `BL/Stock`.
  - Mili la crea y queda **`assigned`**. La **valida quien recibe físicamente el producto**: el depósito (Lorena) o el Local Belgrano.

El sistema replica exactamente eso:

- **Al aprobar:**
  - **Cambio:**
    - Se crea y confirma el `sale.order` con la misma forma: E Commerce, equipo Tienda Nube, etiqueta Cambio, líneas en $0 y las mismas líneas `line_note`. Al final de la nota larga se agrega `CW-000123`.
    - La evidencia se sube como adjunto en el chatter.
    - Si el producto nuevo es otro, con diferencia, o si el envío lo paga el cliente, se agregan líneas con precio como hoy (producto y/o `ENV002EX`). El monto queda en `money.differenceToCollect` para facturación. *(Ver §9.3)*
  - **Cambio y devolución:**
    - Se crea la **devolución del `EC/OUT` original** con el asistente `stock.return.picking` (el mismo que usa `createReturnPicking`), con el destino elegido. Queda `assigned`, sin validar.
    - Destinos: `Fall/Stock`, `EC/Stock`, `BL/Stock`, `LL/Stock` y `RL/Stock`, configurables en el panel. Se sugiere Fall/Stock si es falla y EC/Stock si es disconformidad; Mili puede cambiarlo antes de aprobar.
    - Hoy el depósito crea la devolución cuando llega el producto (§3b). El cambio es que ahora la crea el sistema por adelantado y el depósito la **valida**: desde el módulo o desde Odoo, sin crear otra. Así las devoluciones pendientes quedan a la vista con su antigüedad y no se duplican.
  - Si el producto no tiene `EC/OUT` hecho, porque el pedido original no se despachó desde E Commerce, la aprobación igual avanza. La devolución queda marcada para que Mili la cree a mano.
- **Al recibir:** quien recibe el producto lo marca "recibida" en el módulo. Eso **valida** la devolución (`validatePicking`, con lotes si corresponde) y el stock entra al destino. Si ya la validaron directamente en Odoo, el módulo lo detecta y solo actualiza el estado.
- **Facturación y notas de crédito:** en v1 el sistema **no emite** facturas ni notas de crédito de los cambios web. Deja `money.refundPending` y `money.differenceToCollect` a la vista de facturación.
  - *(Decisión de diseño; ver §8)*

### 5.4 Backend `Reportes`: API nueva

Módulo nuevo `posWebReturns.mjs` (lógica), `posWebReturnsService.mjs` (Odoo y Firestore) y rutas en `posRoutes.mjs`.

**Para el bot**
- Auth por secreto compartido `POS_BOT_SECRET` en el header `x-pos-bot-key`, sin token de usuario del punto de venta.
- Endpoints:
  - `GET  /api/pos/bot/web-returns/purchase?ref=TN1234&phone=…`: devuelve las líneas devolvibles, con `maxReturnable`, fecha y si está fuera de plazo.
  - `GET  /api/pos/bot/web-returns/products?q=…`: devuelve candidatos para el cambio, con precio y stock web.
  - `POST /api/pos/bot/web-returns`: crea la solicitud y la deja en `pendiente_aprobacion`. Valida en el servidor todo lo obligatorio, por ejemplo la evidencia en caso de falla.
  - `POST /api/pos/bot/web-returns/:id/evidence`: sube un archivo (el bot ya lo bajó de Meta).
  - `GET  /api/pos/bot/web-returns/:id`: estado actual.

**Para el panel** (guard `admins`)
- `GET /admin/web-returns?status=…`, `GET /admin/web-returns/:id`
- `POST /admin/web-returns` (carga manual), `PATCH /admin/web-returns/:id` (editar)
- `POST /admin/web-returns/:id/approve | reject | derive | receive | refund-done | close`
- `POST /admin/web-returns/:id/label` (subir la etiqueta del interior)
- `GET /admin/web-returns/count?status=pendiente_aprobacion`, para el badge

**Eventos al bot**
- En cada transición que el cliente tiene que saber, el backend hace `POST {BOT_URL}/api/integrations/pos/web-return-event` con el mismo secreto: `{ id, number, status, botConversationId, payload }`.
- Si el bot no responde, el evento queda en una cola de reintentos dentro de la solicitud (`pendingEvents`).

### 5.5 Bot

- **Entrada:**
  - **Modo menú:** la opción "Cambios" deja de mandar el Google Form y arranca el flujo nuevo, si `WEB_RETURNS_ENABLED=true`. Con el flag apagado, todo queda como hoy.
  - **Modo libre e Instagram:** Claude detecta la intención y usa las herramientas nuevas.
- **Herramientas nuevas para Claude** (en `bot.service.js`, junto a `buscar_productos`):
  - `buscar_compra_para_cambio`
  - `buscar_productos_para_cambio`
  - `crear_solicitud_cambio`
  - Las tres llaman a la API del punto de venta. El borrador de la charla (pedido, líneas, tipo, motivo, logística, evidencia) se guarda en la conversación (`returnDraft`), como ya se hace con `pendingMenuTopic`.
- **Recorrido de la charla:**
  1. Identificar el pedido; se reusa `resolveOrderContext`.
  2. Elegir el o los productos del pedido.
  3. Preguntar si es cambio o devolución.
  4. Preguntar si es falla o disconformidad, y mandar la política correspondiente.
  5. Si es falla, pedir fotos o video.
  6. Si es cambio, elegir el producto nuevo.
  7. Ofrecer la logística según la tabla de §3. Si elige el local, dar dirección y horarios y no crear solicitud.
  8. Confirmar la dirección.
  9. Crear la solicitud y responder: "Tu solicitud CW-000123 quedó en revisión".
- **Evidencia:** las fotos y videos que llegan con `returnDraft` activo se bajan de Meta y se suben a la solicitud. Hoy los de WhatsApp no se guardan.
- **Avisos:** el endpoint `web-return-event` arma el mensaje y lo manda. Si pasaron más de 24 horas desde el último mensaje del cliente, usa una **plantilla de WhatsApp aprobada por Meta**: `cambio_aprobado`, `cambio_rechazado`, `cambio_etiqueta`.
- **Escalada:** si el cliente pide hablar con una persona, o algo no cierra, se escala a `atencion` con el motivo `cambio_devolucion`, como hoy. El borrador queda visible para el operador.

### 5.6 Panel admin: módulo "Cambios web"

- Ítem nuevo en `AdminPanel.jsx` (`ITEMS` y `VIEWS`) con un badge que cuenta las solicitudes `pendiente_aprobacion`.
- **Lista:** filtros por estado, tipo, motivo y zona; búsqueda por CW, TN o cliente.
- **Detalle:**
  - Cliente y compra.
  - Líneas devueltas y nuevas con totales.
  - Galería de evidencia.
  - Logística, historial y estado del reintegro.
- **Acciones:** aprobar, editar, rechazar (con motivo), derivar a local, subir etiqueta, marcar recibida (eligiendo destino), marcar reintegro hecho, cerrar.
- **Carga manual:** busca la compra web con el buscador de `ReturnPicker` (solo origen web) y usa el mismo formulario que el detalle.

### 5.7 Ambiente seguro de desarrollo

- **Firebase:** un proyecto nuevo de pruebas para el backend y el bot. Cada uno con su `.env.development`; los `.env` de producción no se tocan.
- **Backend `Reportes`:**
  - `POS_ODOO_WRITES=dry`: todo `execute_kw` que no sea de lectura (`create`, `write`, `unlink`, `action_*`, `button_*`, wizards) se registra en el log y devuelve un id falso. Las lecturas van al Odoo real.
  - `DISABLE_CRONS=true`: apaga las sincronizaciones, los snapshots y `startPosAutoRetry`.
  - `POS_INVOICING_ENABLED` sin definir.
- **Bot:**
  - `DRY_RUN_SENDS=true`: los envíos a Meta se registran en el log y no se mandan, salvo a los números de una lista blanca, si usamos el número de prueba de Meta.
  - `DISABLE_CRONS=true`.
  - Las lecturas de Tienda Nube y Odoo, reales.
  - Se prueba desde el simulador del panel del bot.
- Los tres corren en local: backend en :3000, front del punto de venta y bot en :3001 con su panel.
- **Antes de producción:** probar con una base de prueba de Odoo (ambiente B) y activar con `WEB_RETURNS_ENABLED`.

## 6. Etapas

0. **Ambiente seguro:**
   - Arreglar el git del front (`git fetch`).
   - Crear las ramas.
   - Agregar los flags de modo prueba y el Firebase de pruebas.
1. **Backend y módulo admin:** modelo, estados, carga manual, aprobar, editar y rechazar, sin bot. Escrituras a Odoo en modo prueba.
2. **Bot:** flujo de charla, evidencia y creación de solicitudes, detrás de `WEB_RETURNS_ENABLED`.
3. **Avisos al cliente y logística:** eventos, plantillas, etiqueta, recepción con destino y reintegro pendiente.
4. **Prueba con base de prueba de Odoo, y activación en producción.**

## 7. Lo que queda a criterio de quien lo construya

- Nombres de archivos, campos y endpoints, siempre que se respete la separación entre la API del bot y la del panel.
- Cómo se implementa el modo prueba de Odoo, siempre que no haya ninguna escritura real posible con `dry`.
- El diseño visual del módulo, siguiendo los componentes y estilos del panel admin actual.
- Los textos del bot, salvo las políticas, que salen de la base de conocimiento o de la config.

## 8. Decisiones tomadas por Claude, a revisar

- La devolución de stock se **crea al aprobar**, sin validar, como hace Mili hoy. Se **valida al recibir** el producto, que es cuando el stock entra de verdad.
- Cuando el cambio es por otro producto con diferencia, el pedido nuevo igual va en $0, como hoy, y la diferencia queda para facturación.
- En v1 el sistema **no emite facturas ni notas de crédito** de los cambios web; facturación se encarga.
- La diferencia a cobrar, cuando el producto nuevo es más caro, y el costo del envío a cargo del cliente se cobran a mano en v1. Mili confirma el pago antes de aprobar.
- Las políticas de falla y de disconformidad se configuran en el panel del bot.
- **Etiqueta del interior (v1):** Mili la sigue generando en Odoo como hoy y la sube al módulo; el bot se la manda al cliente. Que el sistema la genere solo queda para más adelante.
- **Plazo:** se agrega una variante solo para web, de 30 días hábiles desde la entrega, que no saltea feriados (hay una lista de feriados configurable). El `lateInfo` de los locales no se toca. Fuera de plazo se marca, no se bloquea.
- **Identidad del comprador:** si el teléfono no coincide con el pedido, el bot pide el email o el DNI de la compra. Si tampoco coincide, escala a `atencion`. Nunca muestra datos de un pedido que no se pudo validar.
- **Avisos fuera de WhatsApp:**
  - Instagram: se avisa por Instagram si la ventana sigue abierta; si no, se avisa por plantilla de WhatsApp al teléfono de la solicitud.
  - Manual: plantilla de WhatsApp al teléfono cargado.
  - Si no hay teléfono, la solicitud queda marcada como "avisar a mano".
- **Derivada al local:** es un estado final. El local hace el cambio con el flujo del punto de venta. El número CW se guarda en la nota de la orden del local como referencia, sin otro enlace.

## 9. Preguntas abiertas para el equipo

1. *(Resuelta en §5.3: devolución del EC/OUT a Fall, RL, EC o BL.)*
2. *(Resuelta en §5.3: sale.order confirmado en $0, etiqueta Cambio.)* Falta confirmar el significado de las notas `IMPORTADO`/`NACIONAL`/`PROVEEDOR` (¿origen del producto, para reclamar al proveedor?) y si el sistema las puede deducir del producto.
4. Etiqueta del interior: ¿sale de Envío Nube (en las notas aparece "ENVIO NUBE" 74 veces) o de Odoo?
5. ¿El depósito va a aceptar validar una devolución ya creada, en vez de crearla al recibir? ¿Quién la recibe en cada caso: depósito EC, Las Lomas o Belgrano?
3. La diferencia y el envío se cargan como líneas con precio (§3b), pero ¿cómo los paga el cliente: transferencia, link de Mercado Pago o Tienda Nube? ¿Quién define el costo del envío? Cuando cambia a otro producto, ¿la línea va por el precio completo del nuevo o solo por la diferencia?
