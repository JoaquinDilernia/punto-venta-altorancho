# Cobros etapa 2 — Aprobar la caja y mandar el cierre a Odoo

**Goal:** que administración apruebe la caja cerrada de cada local y, al aprobar, el POS registre en Odoo los gastos, los retiros, los movimientos entre cajas y el faltante (o el sobrante confirmado), cada uno en el diario de la caja de la que sale la plata.

**Spec:** `docs/cobros/propuesta-cobros-v4.html` (secciones 2 "Diario y cuentas de cada operación" y 4 "Pantallas"), variante "cancelar al confirmar la factura": los cobros ya entran a Odoo al confirmar (etapa 1), el cierre solo manda lo que sale de la caja y la diferencia.

**Backend:** `../Reportes/backend` (Node ESM, `npm test`). **Front:** `client/` (React + Vite).

## Decisiones (02/12, con administración)

- Aprueba cualquier usuario admin.
- Lista de gastos: de ejemplo (librería 5.3.1.01.120, almacén 5.2.1.01.140, mantenimiento y limpieza 5.1.2.01.120) más "Otro", que administración reclasifica al aprobar. La lista real llega después y se cambia en la configuración.
- Retiro de la caja sin factura → CAIN Caja Interna (52, 1.1.1.01.0010). Retiro de la caja con factura → EFEPE Caja Mayorista Pesos (44, 1.1.1.01.001).
- Faltante → 999000000001 Pérdida por diferencia de efectivo. Sobrante: solo si administración confirma que es real → 999000000002 Ganancia. Diferencia tolerada: $0.
- Todo egreso va en el diario de la caja de la que sale (con factura: caja del local; sin factura: caja interna del local).

## Asientos (uno por operación, publicado, `ref` = `POS caja <sesión> · <clave>` para no duplicar en un reintento)

| Operación | Diario | Debe | Haber |
|---|---|---|---|
| Gasto | caja elegida | cuenta del tipo de gasto | caja elegida |
| Retiro | caja elegida | CAIN (sin factura) / Caja Mayorista (con factura) | caja elegida |
| Movimiento entre cajas | caja de origen | caja de destino | caja de origen |
| Faltante | caja que elige admin | Pérdida por diferencia | esa caja |
| Sobrante confirmado | caja que elige admin | esa caja | Ganancia por diferencia |

Dólares y reintegros en efectivo no se mandan en esta etapa: la aprobación los lista para cargar a mano.

## Tareas

1. **Config** (`posConfig.mjs`): `DEFAULT_SETTINGS.cashClose` con `expenseCategories`, `withdrawalJournalIds`, `lossAccountCode`, `gainAccountCode`; merge en `withSettingsDefaults`; `/config` expone `expenseCategories` (id, label).
2. **Gasto con tipo** (`posCash.mjs`): `buildPosCashMovement` exige `category` de la lista cuando hay lista; el concepto pasa a opcional (por defecto, el nombre del tipo).
3. **Plan del cierre** (`posCashClose.mjs`, puro): `planCashClose(session, orders, { locale, settings, decisions })` → `{ summary, entries, errors, manual, surplus }`. Decisiones de admin: `boxes[movId]`, `categories[movId]`, `differenceBox`, `registerSurplus`.
4. **Odoo** (`posOdoo.mjs`): `findAccountIdsByCode`, `journalDefaultAccountIds`, `findEntryByRef`, `createPostedEntry`.
5. **Aprobación** (`posCashClose.mjs`): `runCashCloseEntries` (idempotente por paso y por `ref`) y `approveCashSession` (lock `aprobando`, estados `aprobada`/`error`, registro de quién y cuándo); `previewCashClose`.
6. **Rutas** (`posRoutes.mjs`, solo admin): `POST /cash/sessions/:id/preview`, `POST /cash/sessions/:id/approve`.
7. **Front caja**: tipo de gasto obligatorio (botones de la lista), detalle opcional.
8. **Front admin** (`CashSessionsView.jsx`): estado de cada caja (Abierta, Para aprobar, Aprobando, Error, Aprobada); panel "Aprobar caja" con lo que falta decidir, los asientos que se van a mandar y lo que queda para cargar a mano.

## Fuera de esta etapa

- Pantalla "Pendientes" (con esta variante el efectivo no deja pendientes; vuelve con Mercado Pago, etapa 3).
- Corregir montos al aprobar (un error de monto se ve como diferencia del cierre).
- Caja en dólares y reintegros en efectivo contra la NC.
