# Cambios y devoluciones: pedido de Cami + bot (plan 2) — Plan

Fecha: 2026-12-16 · Base: `specs/2026-11-20-cambios-web-bot-design.md` (plan 1 ya en producción).
Fuente: `Modificaciones_BOT_Altorancho.docx` de Cami (nueva responsable de Atención al cliente).

Decisiones de Joaquín (16/12):
- Cami trabaja en el módulo **Cambios web** del punto de venta (`/#/admin`), que se amplía.
- Los estados internos **no cambian** (aprobar sigue creando el pedido en Odoo). El panel muestra los **nombres de Cami**.
- Compra en local que el cliente no puede llevar al local → **tarjeta marcada CAMBIO LOCAL**, sin automatización de Odoo.
- Alcance de hoy: bot (plan 2) + pedido de Cami. Los avisos de aprobado/rechazado (plan 3) quedan para después; el bot solo confirma que la solicitud quedó registrada.

Repos y ramas (`feature/cambios-cami` en los tres, desde `main`):
- **Backend:** `DEV-ALTORANCHO/Reportes/backend` (módulos `posWebReturns*.mjs`).
- **Panel POS:** `DEV-ALTORANCHO/punto-venta-altorancho/client` (`pages/admin/WebReturn*.jsx`, `lib/webReturns.js`).
- **Bot:** `DEV-PERSONAL/BOTS/BOT-ALTORANCHO/server`.

Reglas de seguridad: nada de push, deploy, escritura en Firestore/Odoo de producción ni envíos de WhatsApp reales. Solo tests y builds locales.

---

## 1. Contrato de datos (`pos_web_returns`, campos nuevos)

| Campo | Tipo | Notas |
|---|---|---|
| `priority` | `'critica' \| 'alta' \| 'normal'` | Default `'normal'`. Lo manda el bot o lo cambia Cami. |
| `assignee` | `string \| null` | Nombre del responsable (texto libre; el panel ofrece los usuarios admin). |
| `notes` | `[{ at, by, text }]` | Notas internas. Nunca se le muestran al cliente. |
| `cambioLocal` | `boolean` | `true` = compra en local que no se puede llevar al local (excepción CAMBIO LOCAL). |
| `purchase.source` | `'web' \| 'local'` | `local` solo con `cambioLocal`. |
| `purchase.localName` | `string` | Local de la compra (solo `local`). |
| `purchase.ref` | `string` | En `local`: comprobante o lo que dé el cliente (puede ir vacío). |
| `localReason` | `string` | Por qué el cliente no puede ir al local (obligatorio en `cambioLocal`). |
| `returnLines[].color` | `string` | Opcional. |
| `returnLines[].reasonNote` | `string` | Motivo específico de ese producto. |
| `requestedNewLines` | `[{ name, color, qty }]` | Lo que el cliente pide de reemplazo, en texto. Cami elige el producto real (`newLines`) antes de aprobar. |

En `cambioLocal`, `returnLines` son texto libre: `{ name, color, qty, reasonNote, productId: 0 }`, sin `purchaseLineId` ni valores.

**Validaciones:**
- Web, al crear desde el bot: `kind === 'cambio'` exige `newLines` **o** `requestedNewLines`.
- Web, al aprobar: sigue exigiendo `newLines` con `productId > 0` (y evidencia si es falla).
- `cambioLocal`: exige `localReason`, al menos una línea con `name` y `qty > 0`, `customer.name`. Al aprobar **no** toca Odoo: pasa a `aprobada` y registra en `history` `approved-manual`.

**Duplicados:** si ya hay una solicitud en `pendiente_aprobacion` o `aprobada` para el mismo `botConversationId` (y en web el mismo `purchase.ref`), crear devuelve la existente con `duplicate: true`, sin crear otra.

## 2. Backend (Reportes)

1. `validateDraft` y `buildDraftFromInput`: aceptar y normalizar los campos nuevos (`priority`, `color`, `reasonNote` por línea, `requestedNewLines`). Valor desconocido de prioridad → `'normal'`.
2. `POST /bot/web-returns`: suma `priority`, `requestedNewLines`, `returnLines[].color/reasonNote`, y aplica la regla de duplicados. Respuesta: `{ id, number, status, duplicate }`.
3. **Nuevo** `POST /bot/web-returns/local` (clave del bot): `{ channel, botConversationId, phone, customer: { name, phone }, localName, localReason, kind, reason, reasonNote, returnLines: [{ name, color, qty, reasonNote }], requestedNewLines, priority }`. Crea con `cambioLocal: true`, `purchase.source: 'local'`, sin chequeo de identidad. Usa el mismo correlativo `CW-…`. Misma regla de duplicados (por conversación).
4. **Nuevo** `PATCH /admin/web-returns/:id/meta` `{ priority?, assignee? }`: se puede en **cualquier** estado. Deja `history` `meta` con el diff.
5. **Nuevo** `POST /admin/web-returns/:id/notes` `{ text }`: agrega `{ at, by: usuario, text }` (máx. 2000 caracteres) y `history` `note`.
6. Aprobar una `cambioLocal`: sin pasos de Odoo (ver §1).
7. `list`: devuelve también `priority`, `assignee`, `cambioLocal`, `purchase.source`, `requestedNewLines`, `botConversationId`, `channel`, `createdAt`, `logistics.payer/mode`, la primera línea (nombre, color, qty), `reasonNote`. Filtros por query opcionales: `priority`, `kind`, `reason`, `source` (`web|local`), `payer`, `assignee`, `q` (busca en número, ref, nombre del cliente y nombres de producto). Orden por defecto: prioridad (crítica, alta, normal) y, dentro, más antiguas primero; `sort=recent` invierte la antigüedad.
8. Tests (`node --test`) para cada punto: normalización, duplicados, local, meta, notas, filtros/orden (función pura de orden y filtro testeable sin Firestore).

## 3. Panel POS (`client`)

1. `lib/webReturns.js`:
   - `displayStatus(r)` con los nombres de Cami:
     - `pendiente_aprobacion` sin `assignee` y creada por el bot sin tocar → **Recibida por bot**.
     - `pendiente_aprobacion` sin `assignee` → **Pendiente de revisión**.
     - `pendiente_aprobacion` con `assignee` → **En gestión**.
     - `aprobada`: con `logistics.payer === 'cliente'` → **Esperando entrega del cliente**; si no, **Retiro a coordinar**.
     - `recibida` → **Producto recibido**; `reintegro_pendiente` → **Cambio o reintegro pendiente**.
     - `reintegrada`, `cerrada` → **Resuelto**; `rechazada` → **Rechazada**; `derivada_local` → **Derivada al local**.
   - Labels de prioridad y helpers para la tarjeta.
2. **Lista** (`WebReturnsView`): tarjetas con los campos del ejemplo de Cami:
   - Pedido (CW + ref).
   - Tipo/prioridad: "Cambio web · Urgente", con badge **CAMBIO LOCAL**.
   - Producto ("Silla Tube verde x 2").
   - Motivo.
   - Reemplazo (de `requestedNewLines` o `newLines`).
   - Logística/estado (Altorancho/Cliente · estado de Cami).
   - Responsable.
   - Antigüedad ("hace 3 días").

   Filtros: prioridad, antigüedad (más antiguas / más recientes), tipo, canal (web/local), motivo, logística (cliente/Altorancho), estado, responsable y búsqueda. Orden por defecto: críticas primero y más antiguas primero.
3. **Detalle**: selector de prioridad y de responsable (usuarios admin del POS + texto libre), notas internas (lista + agregar), botón **Abrir conversación** → `https://bot.altorancho.com/#/conversations?open=<botConversationId>` (nueva pestaña), sección **Qué pide de reemplazo**, color y motivo por producto, motivo de CAMBIO LOCAL y local de compra. En `cambioLocal` el botón Aprobar dice **Pasar a gestión** y avisa que no crea nada en Odoo.
4. `npm run build` sin errores.

## 4. Bot (BOT-ALTORANCHO/server)

Flags (env): `WEB_RETURNS_ENABLED` = `off` (default) | `test` | `on`; `WEB_RETURNS_TEST_PHONES` (lista separada por comas, ids canónicos de WhatsApp); `POS_API_URL`; `POS_BOT_SECRET`. Con `test`, el flujo nuevo solo corre para los teléfonos de la lista. Para el resto todo sigue como hoy (formulario).

1. `services/posReturns.js`: cliente HTTP del backend (`x-pos-bot-key`): `findPurchase({ ref, phone, email })`, `createWebReturn(body)`, `createLocalReturn(body)`, `uploadEvidence(id, { base64, mimetype })`, `getReturnStatus(id)`. Timeout 20 s, errores legibles.
2. `services/returnsFlow.js` (puro, testeable):
   - `isReturnsFlowOn(contactId, env)`.
   - Texto de instrucciones para Claude con las reglas de Cami (§5).
   - Armado de los cuerpos para el backend desde el input de la tool.
3. Tools nuevas para Claude (solo si el flujo está prendido para ese contacto):
   - `buscar_compra_para_cambio { numero_pedido, email? }`: compra web, productos devolvibles, fecha y fuera de plazo.
   - `registrar_cambio_devolucion { canal_compra: 'web'|'local', numero_pedido?, local_compra?, motivo_no_puede_ir_al_local?, tipo: 'cambio'|'devolucion', motivo: 'falla'|'disconformidad', detalle_motivo, productos: [{ nombre, color, cantidad, motivo, purchaseLineId? }], reemplazo: [{ nombre, color, cantidad }], logistica: 'retiro_domicilio'|'envio_cliente'|'derivado_local', nombre_cliente, prioridad?, notas? }`.

   Al registrar:
   - Se crea la solicitud: web con `purchaseLineId` de `buscar_compra_para_cambio`, local con `/local`.
   - Se suben las fotos y videos del ciclo actual de la charla, que en WhatsApp vienen con `mediaId` (máx. 10).
   - Se guarda `webReturnId` y `webReturnNumber` en la conversación.
   - Se devuelve el número para que Claude confirme: "Tu solicitud CW-000123 quedó registrada; el equipo la revisa y te escribe. No te prometemos fecha hasta confirmarla".
4. Con el flujo prendido:
   - La opción del menú "Cambios y devoluciones" y la detección libre usan las tools en lugar del `CHANGE_FORM_MESSAGE`.
   - La instrucción del KB que manda el formulario queda anulada por la instrucción del flujo (mayor prioridad en el prompt).
5. **Reglas para Claude** (secciones 3 a 7 del documento de Cami):
   - **Paso a paso:** canal (web o local) → cambio o devolución → motivo (disconformidad o falla/error de Alto) → informar la política que aplica → juntar datos → confirmar el registro. Nunca prometer aprobación ni fechas.
   - **Compra en local:** que vaya al local donde compró. Solo San Isidro (Las Lomas) y Belgrano hacen cambios; Alcorta **nunca** se ofrece. Si compró en Alcorta, o realmente no puede ir, se registra como CAMBIO LOCAL con el motivo de la imposibilidad.
   - **Cambio web:**
     - Por disconformidad: puede ir a San Isidro o Belgrano (`derivado_local`); si no, lo envía a Domingo Savio 3011, Las Lomas de San Isidro (`envio_cliente`), con la logística a cargo del cliente.
     - Por falla o error: Alto coordina el retiro y la entrega del reemplazo (`retiro_domicilio`, a cargo de Alto).
   - **Devolución:**
     - Solo compras web, dentro de 30 días hábiles. Fuera de plazo no se rechaza: se registra igual y lo decide el equipo.
     - Por disconformidad: lo entrega en San Isidro (`derivado_local`) y después se gestiona el reintegro online; no se devuelve el dinero en el momento.
     - Por falla: Alto coordina el retiro.
   - **Datos obligatorios** (sección 7):
     - Nombre y apellido, pedido web o local de compra, tipo y motivo.
     - Por producto: nombre, color, cantidad y motivo.
     - Si es cambio, qué quiere a cambio (nombre, color, cantidad); diferenciar qué cambia de por qué.
     - Fotos si es falla.
     - Pedir lo que falta sin repetir preguntas ya respondidas. Varios productos en una misma solicitud.
   - **Prioridad:** `critica` si el cliente está muy enojado o el reclamo es grave; `alta` si es falla; si no, `normal`.
6. Tests `node --test` de `returnsFlow.js` (flag, armado de cuerpos web y local, Alcorta nunca ofrecido en las instrucciones) y del cliente HTTP con fetch falso.

## 5. Después de hoy (no en este plan)

- Avisos de aprobado, rechazado y etiqueta (plan 3).
- Plantillas de Meta.
- Prueba con la base de prueba de Odoo.
- Activación `WEB_RETURNS_ENABLED=on`.
