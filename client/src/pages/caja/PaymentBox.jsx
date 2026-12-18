import { Fragment, useEffect, useRef, useState } from 'react';
import { api, getFxToday } from '../../lib/api.js';
import { formatMoney, formatUsd } from '../../lib/labels.js';
import { round2 } from '../../lib/format.js';
import { Chip, Notice } from '../../components/ui.jsx';
import { moneyText, parseMoney } from './money.js';
import GiftCardBox from './GiftCardBox.jsx';
import styles from './caja.module.css';

const SPLIT_WARNING = 'Con pago dividido se aplica el menor descuento de los medios elegidos';
const CONFIRM_NOUN = { venta: 'venta', cambio: 'cambio', devolucion: 'devolución' };
const CASH_ONLY_METHODS = ['efectivo', 'efectivo_usd'];
// Transferencia se puede repetir en el pago dividido (el cliente transfiere en
// partes). Los medios con detalle (cuotas) también, con otro detalle.
const TRANSFER_METHOD_ID = 'transferencia';

// Efectivo USD se compara por `usd` y la cotización: los pesos (`amount`) los fija el servidor al confirmar.
const keyOf = (payments, withOp = true) => JSON.stringify((payments ?? []).map((p) => [p.methodId, p.detailId ?? null, p.usd != null ? null : p.amount ?? null, withOp ? p.operationNumber ?? null : null, p.usd ?? null, p.usd != null ? p.rate ?? null : null]));
// N° de operación de Mercado Pago: solo dígitos (el servidor también lo limpia).
const opDigits = (s) => String(s ?? '').replace(/\D/g, '') || null;
const withOp = (p, raw) => { const op = opDigits(raw); return op ? { ...p, operationNumber: op } : p; };

function OperationInput({ method, value, onChange, onCommit, disabled, small = false }) {
  if (!method?.operation) return null;
  return (
    <input
      className={`input ${small ? 'input-sm ' : ''}num`}
      inputMode="numeric"
      aria-label={`N° de operación de ${method.label}`}
      placeholder={method.operation === 'required' ? 'N° de operación (obligatorio)' : 'N° de operación (opcional)'}
      value={value ?? ''}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onCommit}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onCommit?.(); } }}
    />
  );
}
const pct = (n) => `${String(n).replace('.', ',')} %`;

// ---- Cobros de Mercado Pago (order.mp) ----
// Clave de cada pago como en el servidor: las transferencias `transferencia:#n`
// (n en el orden de la venta), el resto `methodId:detailId`.
export const mpKeysOf = (payments) => {
  let n = 0;
  return (payments ?? []).map((p) => (p.methodId === TRANSFER_METHOD_ID ? `${TRANSFER_METHOD_ID}:#${++n}` : `${p.methodId}:${p.detailId ?? ''}`));
};
const MP_STATUS = {
  verificado: { tone: 'done', transfer: 'Verificada', card: 'Verificado' },
  pendiente: { tone: 'pending', transfer: 'Pendiente de acreditación', card: 'Sin verificar' },
  dudoso: { tone: 'sent', transfer: 'Dudosa', card: 'Dudoso' },
  no_encontrado: { tone: 'removed', transfer: 'No encontrada', card: 'No encontrado' },
  conciliado: { tone: 'done', transfer: 'Conciliada', card: 'Conciliado' },
  resuelto: { tone: 'neutral', transfer: 'Resuelta', card: 'Resuelto' },
};

// Estado en Mercado Pago de un cobro y, en el borrador, "Buscar en Mercado Pago".
function MpStatus({ result, transfer, onCheck, checking = false, disabled = false }) {
  const meta = result ? MP_STATUS[result.status] : null;
  if (!meta && !onCheck) return null;
  return (
    <div className={styles.mpStatus}>
      {meta && <Chip tone={meta.tone}>{transfer ? meta.transfer : meta.card}</Chip>}
      {onCheck && (
        <button type="button" className="btn btn-ghost btn-sm" disabled={disabled || checking} onClick={onCheck}>
          {checking ? 'Buscando…' : 'Buscar en Mercado Pago'}
        </button>
      )}
      {result?.error && <span className={styles.hint}>{result.error}</span>}
    </div>
  );
}

// `taken`: medios ya elegidos en las otras filas (no se ofrecen salvo los repetibles).
function MethodSelect({ methods, row, taken, onChange, disabled }) {
  const method = methods.find((m) => m.id === row.methodId);
  const offered = methods.filter((m) => m.id === row.methodId || m.id === TRANSFER_METHOD_ID || m.details?.length > 0 || !taken.has(m.id));
  return (
    <>
      <select className="select select-sm" aria-label="Medio de pago" value={row.methodId} disabled={disabled} onChange={(e) => onChange({ methodId: e.target.value, detailId: '', operationNumber: '' })}>
        <option value="">Medio…</option>
        {offered.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
      </select>
      {method?.details?.length > 0 && (
        <select className="select select-sm" aria-label="Detalle del medio de pago" value={row.detailId} disabled={disabled} onChange={(e) => onChange({ detailId: e.target.value })}>
          <option value="">Detalle…</option>
          {method.details.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
        </select>
      )}
    </>
  );
}

// Cobro: medio de pago (simple o dividido), descuento extra, desglose del
// servidor y "Confirmar con / sin factura". Los totales vienen SIEMPRE de `preview`
// (o de `order.totals` si el pedido ya no se puede cambiar).
// `onPatch(body)` devuelve la respuesta de `GET /orders/:id` posterior o null.
// En cambios cobra solo `collect` (la diferencia); sin nada para cobrar no pide
// medio de pago y muestra `children` (p. ej. RefundBox) en su lugar.
// Directorio: no se cobra en el momento ni se factura (no pide medio de pago).
// `invoiceHint`: la compra que vuelve tenía factura y hay algo nuevo (para la NC).
export default function PaymentBox({
  order, preview, config, locale, busy, payError, editable, canConfirm, blockers, confirming, confirmError,
  onPatch, onConfirm, onGoCash, onAddGift, onRemoveGift, invoiceHint = false, confirmingWith = null, children = null,
  onCheckMp = null, mpChecking = false,
}) {
  const creditMethod = config.creditMethod ?? { id: 'saldo', label: 'Saldo a favor', discountPct: 0 };
  const saved = order.payments ?? [];

  // Saldo a favor del cliente: es un medio de pago más mientras alcance algo.
  const doc = String(order.customer?.docNumber ?? '').replace(/\D/g, '');
  const [credit, setCredit] = useState(null); // { balance } | null
  useEffect(() => {
    let alive = true;
    setCredit(null);
    if (!editable || doc.length < 7) return undefined;
    api(`/credits?doc=${doc}`).then((r) => alive && setCredit(r)).catch(() => {});
    return () => { alive = false; };
  }, [doc, editable]);
  const available = credit?.balance ?? 0;
  const savedSaldo = saved.some((p) => p.methodId === creditMethod.id);
  const withCredit = available > 0 || savedSaldo;
  const saldoMethod = { ...creditMethod, label: available > 0 ? `${creditMethod.label} (disponible ${formatMoney(available)})` : creditMethod.label };

  const methods = [
    ...(config.paymentMethods ?? []).filter((m) => m.active !== false && m.id !== creditMethod.id).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
    ...(withCredit ? [saldoMethod] : []),
  ];
  const methodById = new Map([...(config.paymentMethods ?? []).map((m) => [m.id, m]), [creditMethod.id, saldoMethod]]);
  const isUsd = (id) => methodById.get(id)?.currency === 'USD';

  const [mode, setMode] = useState(saved.length > 1 ? 'split' : 'single');
  const [single, setSingle] = useState({ methodId: saved[0]?.methodId ?? '', detailId: saved[0]?.detailId ?? '', operationNumber: saved[0]?.operationNumber ?? '' });
  // Dólares recibidos con Efectivo USD como único medio. Siempre arranca vacío: lo
  // guardado puede ser el provisorio de chooseMethod, y no se confirma hasta que la
  // caja escriba y guarde lo que recibió (también después de reabrir el pedido).
  const [usdText, setUsdText] = useState('');
  const chosenMethod = useRef(single.methodId);
  // En las filas de Efectivo USD el monto se escribe en dólares.
  const [rows, setRows] = useState(() => (saved.length > 1
    ? saved.map((p) => ({ methodId: p.methodId, detailId: p.detailId ?? '', amount: moneyText(p.usd ?? p.amount), operationNumber: p.operationNumber ?? '' }))
    : []));
  const [splitError, setSplitError] = useState('');
  const [coupon, setCoupon] = useState('');
  const [discountError, setDiscountError] = useState('');

  const totals = preview?.totals ?? order.totals ?? null;
  const exchange = (order.returnLines ?? []).length > 0;
  const hasNewLines = (order.lines ?? []).some((l) => l.status !== 'eliminado');
  // Lo que se cobra: en un cambio, solo la diferencia.
  const due = totals ? (totals.collect ?? totals.total) : 0;
  const net = totals?.net ?? due;
  const directorio = order.priceList === 'directorio';
  const giftCards = order.giftCards ?? [];
  const giftValue = totals?.giftValue ?? 0;
  const hasGifts = giftValue > 0;
  const noPayment = directorio || (exchange && Boolean(totals) && due === 0) || (hasGifts && due === 0);
  const extra = preview ? preview.extraDiscount : order.extraDiscount;
  const previewError = preview?.error ?? '';
  const disabled = busy || confirming;
  const invoicesOk = locale?.invoices !== false;

  // Cotización del dólar: la escribe la caja en cada venta (decisión 18/12/2026).
  // El blue del día se muestra solo como referencia; si no llega, no frena nada.
  const usdWanted = mode === 'single' ? isUsd(single.methodId) : rows.some((r) => isUsd(r.methodId));
  const [rateText, setRateText] = useState(() => moneyText(saved.find((p) => p.usd != null)?.rate ?? ''));
  const [blue, setBlue] = useState(null); // { date, rate } | null
  const blueRequest = useRef(null);
  useEffect(() => {
    if (!editable || !usdWanted || blueRequest.current) return;
    blueRequest.current = getFxToday().then((r) => setBlue(r?.rate ? r : null), () => { blueRequest.current = null; });
  }, [editable, usdWanted]);
  const rateIn = parseMoney(rateText);
  const rate = rateIn.ok && rateIn.value > 0 ? round2(rateIn.value) : null;
  // Tolerancia de centavos con dólares: un centavo de dólar en pesos.
  const usdTol = rate ? round2(rate * 0.01) : 0;
  const usdIn = parseMoney(usdText);

  // Un local que no factura no puede tener la factura pedida: se apaga una sola vez.
  const clearedInvoice = useRef(false);
  useEffect(() => {
    if (editable && !invoicesOk && order.wantsInvoice && !clearedInvoice.current) {
      clearedInvoice.current = true;
      onPatch({ wantsInvoice: false });
    }
  });

  const needsDetail = (id) => (methodById.get(id)?.details?.length ?? 0) > 0;
  const opOf = (id) => methodById.get(id)?.operation ?? null;
  const rowComplete = (r) => Boolean(r.methodId) && (!needsDetail(r.methodId) || Boolean(r.detailId));
  const rowsPayload = () => {
    const parsed = rows.map((r) => ({ r, amount: parseMoney(r.amount) }));
    if (rows.length < 2 || parsed.some(({ r, amount }) => !rowComplete(r) || !amount.ok || amount.value <= 0)) return null;
    if (!rate && rows.some((r) => isUsd(r.methodId))) return null;
    return parsed.map(({ r, amount }) => (isUsd(r.methodId)
      ? { methodId: r.methodId, detailId: null, usd: round2(amount.value), rate }
      : withOp({ methodId: r.methodId, detailId: r.detailId || null, amount: round2(amount.value) }, r.operationNumber)));
  };
  const singlePayment = () => {
    if (!rowComplete(single)) return null;
    if (isUsd(single.methodId)) return rate && usdIn.ok && usdIn.value > 0 ? { methodId: single.methodId, detailId: null, usd: round2(usdIn.value), rate } : null;
    return withOp({ methodId: single.methodId, detailId: single.detailId || null, amount: null }, single.operationNumber);
  };
  // Pesos de un pago: los de Efectivo USD salen de la cotización.
  const pesosOf = (p) => (p.usd != null ? round2(p.usd * rate) : p.amount);

  const singleUsd = mode === 'single' && isUsd(single.methodId);
  const usdDue = rate ? round2(due / rate) : null;
  const usdConverted = rate && usdIn.ok ? round2(usdIn.value * rate) : null;
  // Con Efectivo USD como único medio: vuelto en pesos enteros, o lo que falta en dólares.
  const usdChange = singleUsd && usdConverted != null && usdConverted > due ? Math.round(usdConverted - due) : 0;
  const usdMissing = singleUsd && usdConverted != null && usdIn.value > 0 && usdConverted < due - usdTol
    ? Math.ceil(Math.round(((due - usdConverted) / rate) * 1e4) / 100) / 100 : 0;

  const singleDesired = singlePayment();
  const desired = mode === 'single' ? (singleDesired ? [singleDesired] : null) : rowsPayload();
  const paymentBlockers = [];
  const creditConsumed = Boolean(order.creditAllocation?.length);
  // Con el saldo ya descontado el pago no se cambia (el servidor lo rechaza).
  const payDisabled = disabled || creditConsumed;
  const saldoWanted = mode === 'single'
    ? (single.methodId === creditMethod.id ? due : 0)
    : rows.reduce((sum, r) => { const a = parseMoney(r.amount); return r.methodId === creditMethod.id && a.ok ? sum + a.value : sum; }, 0);
  const splitDiff = mode === 'split' && desired && totals ? Math.abs(round2(due - desired.reduce((sum, d) => sum + pesosOf(d), 0))) : 0;
  if (editable && !noPayment) {
    if (usdWanted && !rate) {
      paymentBlockers.push('Escribí la cotización del dólar');
    } else if (usdWanted && (exchange || hasGifts)) {
      paymentBlockers.push('Una venta en dólares no admite gift card ni cambio');
    } else if (!desired) {
      if (mode === 'split') paymentBlockers.push('Completá los medios y montos del pago dividido');
      else if (singleUsd) paymentBlockers.push('Escribí los dólares recibidos');
      else paymentBlockers.push(single.methodId && needsDetail(single.methodId) ? 'Elegí las cuotas' : 'Elegí el medio de pago');
    } else if (splitDiff >= 0.01 && splitDiff > (desired.some((d) => d.usd != null) ? usdTol : 0)) {
      paymentBlockers.push(`Los pagos tienen que sumar ${exchange ? 'lo que se cobra' : 'el total'} (${formatMoney(due)})`);
    } else if (usdMissing > 0) {
      paymentBlockers.push(`Faltan ${formatUsd(usdMissing)}`);
    } else if (!creditConsumed && credit && round2(saldoWanted) > available + 0.001) {
      paymentBlockers.push(`El saldo a favor alcanza para ${formatMoney(available)}: dividí el pago`);
    } else if (keyOf(desired) !== keyOf(saved)) {
      if (mode === 'split') paymentBlockers.push('Tocá "Aplicar pago dividido"');
      else if (singleUsd) paymentBlockers.push(busy ? 'Se están guardando los dólares recibidos' : 'Tocá Enter en los dólares recibidos para guardarlos');
      else if (keyOf(desired, false) === keyOf(saved, false)) paymentBlockers.push(busy ? 'Se está guardando el n° de operación' : 'Tocá Enter en el n° de operación para guardarlo');
      else paymentBlockers.push(busy ? 'Se está guardando el medio de pago' : 'No se guardó el medio de pago: volvé a elegirlo');
    }
  }
  const missingOp = editable && !noPayment && desired ? desired.find((p) => opOf(p.methodId) === 'required' && !p.operationNumber) : null;
  if (missingOp) paymentBlockers.push(`Escribí el n° de operación de ${methodById.get(missingOp.methodId)?.label ?? missingOp.methodId}`);
  const allBlockers = [...paymentBlockers, ...blockers];
  // Lo consultado en Mercado Pago vale para el pago guardado (cambiarlo lo borra).
  const mpKeys = mpKeysOf(saved);
  const synced = Boolean(desired) && keyOf(desired) === keyOf(saved);
  const mpOf = (i) => order.mp?.[mpKeys[i]] ?? null;
  const transferStatus = (i) => (
    <MpStatus result={mpOf(i)} transfer onCheck={onCheckMp} checking={mpChecking} disabled={disabled} />
  );
  const confirmDisabled = disabled || !canConfirm || Boolean(previewError) || allBlockers.length > 0;

  // ---- Pago simple ----
  async function chooseMethod(m) {
    const again = single.methodId === m.id;
    chosenMethod.current = m.id;
    setSingle({ methodId: m.id, detailId: '', operationNumber: '' });
    if (m.currency === 'USD') {
      // Otra vez Efectivo USD: no se borra lo que ya se escribió.
      if (again && usdText) return;
      // Con la cotización ya escrita se guarda un monto provisorio para que el
      // desglose use su descuento; la caja después escribe y guarda lo que recibió.
      setUsdText('');
      if (rate) onPatch({ payments: [{ methodId: m.id, detailId: null, usd: Math.max(0.01, round2(due / rate)), rate }] });
      return;
    }
    if (!m.details?.length) onPatch({ payments: [{ methodId: m.id, detailId: null }] });
  }
  function chooseDetail(detailId) {
    setSingle((s) => ({ ...s, detailId }));
    if (detailId) onPatch({ payments: [withOp({ methodId: single.methodId, detailId }, single.operationNumber)] });
  }
  // Guarda el n° de operación o los dólares recibidos (Enter o al salir del campo).
  function commitSingle() {
    const payment = singlePayment();
    if (payment && keyOf([payment]) !== keyOf(saved)) onPatch({ payments: [payment] });
  }

  // ---- Pago dividido ----
  function startSplit() {
    setSplitError('');
    chosenMethod.current = '';
    setRows([{ ...single, amount: isUsd(single.methodId) ? usdText : '' }, { methodId: '', detailId: '', amount: '', operationNumber: '' }]);
    setMode('split');
  }
  function endSplit() {
    setSplitError('');
    const first = rows.find(rowComplete);
    chosenMethod.current = first?.methodId ?? '';
    setMode('single');
    if (first && isUsd(first.methodId)) {
      setSingle({ methodId: first.methodId, detailId: '', operationNumber: '' });
      setUsdText(first.amount);
      const dollars = parseMoney(first.amount);
      if (rate && dollars.ok && dollars.value > 0) onPatch({ payments: [{ methodId: first.methodId, detailId: null, usd: round2(dollars.value), rate }] });
    } else if (first) {
      setSingle({ methodId: first.methodId, detailId: first.detailId, operationNumber: first.operationNumber ?? '' });
      onPatch({ payments: [withOp({ methodId: first.methodId, detailId: first.detailId || null }, first.operationNumber)] });
    } else {
      setSingle({ methodId: '', detailId: '', operationNumber: '' });
    }
  }
  const setRow = (i, change) => setRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, ...change } : r)));
  // Al pasar de pesos a dólares (o al revés) el monto escrito ya no vale.
  const changeRowMethod = (i, change) => setRow(i, 'methodId' in change && isUsd(change.methodId) !== isUsd(rows[i].methodId) ? { ...change, amount: '' } : change);
  // Pesos de una fila: las de Efectivo USD, a la cotización escrita.
  const rowPesos = (r) => {
    const a = parseMoney(r.amount);
    if (!a.ok) return 0;
    return isUsd(r.methodId) ? (rate ? round2(a.value * rate) : 0) : a.value;
  };
  const assigned = round2(rows.reduce((sum, r) => sum + rowPesos(r), 0));
  const rest = totals ? round2(due - assigned) : 0;
  const restOk = Math.abs(rest) <= (rows.some((r) => isUsd(r.methodId)) ? usdTol : 0);
  // "Resto": lo que falta; con saldo, hasta lo disponible; en dólares, a la cotización.
  function fillRest(i) {
    const others = rows.reduce((sum, r, idx) => (idx === i ? sum : sum + rowPesos(r)), 0);
    let amount = Math.max(0, due - others);
    if (rows[i].methodId === creditMethod.id && credit) amount = Math.min(amount, available);
    if (!totals) return;
    if (isUsd(rows[i].methodId)) {
      if (rate) setRow(i, { amount: moneyText(round2(amount / rate)) });
    } else setRow(i, { amount: moneyText(round2(amount)) });
  }
  async function applySplit() {
    const payload = rowsPayload();
    if (!payload) { setSplitError('Completá el medio, el detalle y un monto mayor a 0 en cada fila'); return; }
    setSplitError('');
    await onPatch({ payments: payload });
  }

  // ---- Descuento extra ----
  const promotions = (config.promotions ?? []).filter((p) => p.kind === 'motivo');
  async function setDiscount(choice) {
    setDiscountError('');
    const res = await onPatch({ discountChoice: choice });
    if (choice && res?.preview?.error) {
      setDiscountError(res.preview.error);
      await onPatch({ discountChoice: null });
    }
    if (choice?.code) setCoupon('');
  }

  const choice = order.discountChoice;
  const cuitNoIva = String(order.customer?.docNumber ?? '').replace(/\D/g, '').length === 11 && !order.customer?.afipResponsibility;
  // Con o sin factura se elige al confirmar (dos botones). Un reintento sigue con lo elegido.
  const canInvoice = canConfirm && order.status !== 'error' && invoicesOk && !directorio && (!exchange || hasNewLines);
  const noun = CONFIRM_NOUN[order.kind] ?? 'venta';
  // Sin factura se cobra solo en efectivo (el servidor también lo valida).
  const cashOnly = noPayment || (saved.length > 0 && saved.every((p) => CASH_ONLY_METHODS.includes(p.methodId)));
  const noInvoiceBlocked = (!cashOnly && !directorio) || invoiceHint || hasGifts;
  return (
    <aside className={styles.payBox} aria-label="Cobro">
      <div className={styles.payBody}>
        <h2 className={styles.payTitle}>Cobro</h2>
        <Notice kind="error">{previewError && !choice ? previewError : ''}</Notice>
        <Notice kind="error">{payError}</Notice>

        {editable ? (
          <>
            {directorio && (
              <section className={styles.paySection}>
                <Notice kind="info">Venta a Directorio: al costo y no se cobra ahora. Se registra como venta interna (sin ARCA) a cobrar, y sale el stock.</Notice>
              </section>
            )}
            {!directorio && !exchange && invoicesOk && (
              <GiftCardBox giftCards={giftCards} editable busy={busy || confirming} onAdd={onAddGift} onRemove={onRemoveGift} needsInvoice={!order.wantsInvoice} />
            )}
            {noPayment && !directorio && (children ?? (
              <section className={styles.paySection}>
                <p className={styles.hint}>{hasGifts && !exchange ? 'Las gift cards cubren la compra: no hay nada para cobrar.' : 'Lo que vuelve cubre lo nuevo: no hay nada para cobrar ni para devolver.'}</p>
              </section>
            ))}
            {!noPayment && (<>
            <section className={styles.paySection}>
              <h3 className={styles.sectionLabel}>Medio de pago{exchange ? ` (se cobra ${formatMoney(due)})` : ''}</h3>
              {withCredit && <p className={styles.hint}>Pagar con saldo no suma descuento de efectivo</p>}
              {creditConsumed && <Notice kind="info">El saldo ya se descontó: para cambiar el pago anulá el pedido y armalo de nuevo</Notice>}
              {usdWanted && (
                <label className="field">
                  <span className="field-label">Cotización del dólar ($ por US$){blue ? ` · blue de hoy ${formatMoney(blue.rate)}` : ''}</span>
                  <input
                    className="input num"
                    inputMode="decimal"
                    placeholder="Ej. 1.450"
                    value={rateText}
                    disabled={payDisabled}
                    onChange={(e) => setRateText(e.target.value)}
                    onBlur={() => { if (mode === 'single') commitSingle(); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (mode === 'single') commitSingle(); } }}
                  />
                </label>
              )}
              {mode === 'single' ? (
                <>
                  <div className={styles.methodGrid}>
                    {methods.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        className={`${styles.method} ${single.methodId === m.id ? styles.methodOn : ''}`}
                        aria-pressed={single.methodId === m.id}
                        disabled={payDisabled}
                        onClick={() => chooseMethod(m)}
                      >
                        {m.label}{m.discountPct > 0 && <small> −{pct(m.discountPct)}</small>}
                      </button>
                    ))}
                  </div>
                  {needsDetail(single.methodId) && (
                    <label className="field">
                      <span className="field-label">{methodById.get(single.methodId)?.label}: elegí</span>
                      <select className="select" value={single.detailId} disabled={payDisabled} onChange={(e) => chooseDetail(e.target.value)}>
                        <option value="">Elegí…</option>
                        {methodById.get(single.methodId).details.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
                      </select>
                    </label>
                  )}
                  {singleUsd && rate && (
                    <>
                      <p className="num"><strong>Total: {formatUsd(usdDue)}</strong> a {formatMoney(rate)}</p>
                      <label className="field">
                        <span className="field-label">Recibido (US$)</span>
                        <input
                          className="input num"
                          inputMode="decimal"
                          placeholder={moneyText(usdDue)}
                          value={usdText}
                          disabled={payDisabled}
                          onChange={(e) => setUsdText(e.target.value)}
                          onBlur={commitSingle}
                          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitSingle(); } }}
                        />
                      </label>
                      {usdChange > 0 && <p className={`${styles.assign} num`}>Vuelto: {formatMoney(usdChange)} ({formatUsd(round2(usdIn.value - due / rate))})</p>}
                    </>
                  )}
                  <OperationInput method={methodById.get(single.methodId)} value={single.operationNumber} disabled={payDisabled} onChange={(v) => setSingle((s) => ({ ...s, operationNumber: v }))} onCommit={commitSingle} />
                  {single.methodId === TRANSFER_METHOD_ID && synced && transferStatus(0)}
                  <button type="button" className="btn btn-ghost btn-sm" disabled={payDisabled} onClick={startSplit}>Dividir pago</button>
                </>
              ) : (
                <>
                  <p className={styles.hint}>{SPLIT_WARNING}</p>
                  <p className={styles.hint}>El total se recalcula al aplicar: con pago dividido vale el menor descuento</p>
                  {rows.map((r, i) => (
                    <Fragment key={i}>
                    <div className={styles.splitRow}>
                      <MethodSelect methods={methods} row={r} taken={new Set(rows.filter((_, idx) => idx !== i).map((x) => x.methodId))} disabled={payDisabled} onChange={(change) => changeRowMethod(i, change)} />
                      <input className="input input-sm num" inputMode="decimal" aria-label={isUsd(r.methodId) ? 'Monto (US$)' : 'Monto'} placeholder={isUsd(r.methodId) ? 'Monto (US$)' : 'Monto'} value={r.amount} disabled={payDisabled} onChange={(e) => setRow(i, { amount: e.target.value })} />
                      {isUsd(r.methodId) && <span className={`${styles.hint} num`}>{rate ? `= ${formatMoney(rowPesos(r))}` : 'Sin cotización'}</span>}
                      <OperationInput small method={methodById.get(r.methodId)} value={r.operationNumber} disabled={payDisabled} onChange={(v) => setRow(i, { operationNumber: v })} />
                      {r.methodId === creditMethod.id
                        ? <button type="button" className="btn btn-ghost btn-sm" disabled={payDisabled} onClick={() => fillRest(i)} title="Lo que falta, hasta el saldo disponible">Completar con saldo</button>
                        : <button type="button" className="btn btn-ghost btn-sm" disabled={payDisabled} onClick={() => fillRest(i)} title={isUsd(r.methodId) ? 'Lo que falta, en dólares a la cotización escrita' : 'Completar con lo que falta'}>{isUsd(r.methodId) ? 'Completar' : 'Resto'}</button>}
                      {rows.length > 2 && <button type="button" className="btn btn-ghost btn-sm" aria-label="Quitar fila" disabled={payDisabled} onClick={() => setRows((prev) => prev.filter((_, idx) => idx !== i))}>×</button>}
                    </div>
                    {r.methodId === TRANSFER_METHOD_ID && synced && transferStatus(i)}
                    </Fragment>
                  ))}
                  <p className={`${styles.assign} num ${restOk ? styles.assignOk : styles.assignBad}`} role="status">
                    {restOk ? 'Montos completos' : rest > 0 ? `Falta asignar ${formatMoney(rest)}` : `Sobra ${formatMoney(-rest)}`}
                  </p>
                  <Notice kind="error">{splitError}</Notice>
                  <div className={styles.rowActions}>
                    <button type="button" className="btn btn-secondary btn-sm" disabled={payDisabled || rows.length >= 4} onClick={() => setRows((prev) => [...prev, { methodId: '', detailId: '', amount: '', operationNumber: '' }])}>Agregar medio</button>
                    <button type="button" className="btn btn-primary btn-sm" disabled={payDisabled} onClick={applySplit}>Aplicar pago dividido</button>
                    <button type="button" className="btn btn-ghost btn-sm" disabled={payDisabled} onClick={endSplit}>Pago simple</button>
                  </div>
                </>
              )}
            </section>

            <section className={styles.paySection}>
              <h3 className={styles.sectionLabel}>Descuento extra</h3>
              <select
                className="select"
                aria-label="Motivo de descuento"
                value={choice?.promotionId ?? ''}
                disabled={disabled}
                onChange={(e) => setDiscount(e.target.value ? { promotionId: e.target.value } : null)}
              >
                <option value="">Sin descuento elegido</option>
                {promotions.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.type === 'pct' ? pct(p.value) : formatMoney(p.value)})</option>)}
              </select>
              <div className={styles.couponRow}>
                <input className="input input-sm" aria-label="Cupón" placeholder="Cupón" value={coupon} disabled={disabled} onChange={(e) => setCoupon(e.target.value)} />
                <button type="button" className="btn btn-secondary btn-sm" disabled={disabled || !coupon.trim()} onClick={() => setDiscount({ code: coupon.trim() })}>Aplicar</button>
              </div>
              {choice?.code && <p className={styles.hint}>Cupón {choice.code} elegido. <button type="button" className={styles.linkBtn} disabled={disabled} onClick={() => setDiscount(null)}>Quitar</button></p>}
              {choice && previewError && (
                <>
                  <Notice kind="error">{previewError}</Notice>
                  <button type="button" className="btn btn-secondary btn-sm" disabled={disabled} onClick={() => setDiscount(null)}>Quitar descuento elegido</button>
                </>
              )}
              <Notice kind="error">{discountError}</Notice>
              {extra && !choice && <p className={styles.autoNote}>Aplicado automáticamente: {extra.name} {extra.type === 'pct' ? pct(extra.value) : formatMoney(extra.value)}</p>}
            </section>
            </>)}

            {canInvoice && cuitNoIva && <Notice kind="info">Para facturar a un CUIT buscalo en ARCA (A o B)</Notice>}
            {(!exchange || hasNewLines) && !directorio && !invoicesOk && <p className={styles.hint}>Este local todavía no factura desde el sistema</p>}
          </>
        ) : (
          <>
          {giftCards.length > 0 && <GiftCardBox giftCards={giftCards} editable={false} />}
          <section className={styles.paySection}>
            <h3 className={styles.sectionLabel}>Medio de pago</h3>
            {saved.length === 0 && <p className={styles.hint}>{directorio ? 'Directorio: no se cobra' : exchange ? 'Sin cobro' : 'Sin datos de pago'}</p>}
            {saved.map((p, i) => {
              const m = methodById.get(p.methodId);
              const d = m?.details?.find((x) => x.id === p.detailId);
              return (
                <Fragment key={`${p.methodId}:${p.detailId ?? ''}:${i}`}>
                  <p className={styles.payLine}>
                    <span>{m?.label ?? p.methodId}{d ? ` · ${d.label}` : ''}{p.usd != null ? ` · ${formatUsd(p.usd)}` : ''}{p.change > 0 ? ` · vuelto ${formatMoney(p.change)}` : ''}</span>
                    {p.amount != null && <strong className="num">{formatMoney(p.amount)}</strong>}
                  </p>
                  {/* Estado en Mercado Pago; en un pedido en error todavía se puede buscar la transferencia. */}
                  <MpStatus
                    result={mpOf(i)}
                    transfer={p.methodId === TRANSFER_METHOD_ID}
                    onCheck={canConfirm && p.methodId === TRANSFER_METHOD_ID ? onCheckMp : null}
                    checking={mpChecking}
                    disabled={disabled}
                  />
                </Fragment>
              );
            })}
            {(order.refund?.cashBack ?? []).map((c) => (
              <p key={`r:${c.methodId}`} className={styles.payLine}>
                <span>Reintegro · {methodById.get(c.methodId)?.label ?? c.methodId}</span>
                <strong className="num">{formatMoney(c.amount)}</strong>
              </p>
            ))}
            {order.refund?.credit > 0 && (
              <p className={styles.payLine}><span>Saldo a favor generado</span><strong className="num">{formatMoney(order.refund.credit)}</strong></p>
            )}
            {extra && <p className={styles.autoNote}>Descuento extra: {extra.name}</p>}
            <p className={styles.hint}>{order.invoiceMode === 'internal' ? 'Venta interna (sin factura)' : order.wantsInvoice ? 'Con factura' : 'Sin factura'}</p>
          </section>
          </>
        )}

        {totals && !exchange && (
          <dl className={styles.breakdown}>
            <div><dt>Productos</dt><dd className="num">{formatMoney(totals.products)}</dd></div>
            <div><dt>Descuento medio de pago{totals.paymentPct > 0 ? ` (${pct(totals.paymentPct)}${hasGifts ? ' sobre la diferencia' : ''})` : ''}</dt><dd className="num">− {formatMoney(totals.paymentDiscount)}</dd></div>
            <div className={styles.bold}><dt>Subtotal</dt><dd className="num">{formatMoney(totals.subtotal)}</dd></div>
            {extra && <div><dt>Descuento extra ({extra.name})</dt><dd className="num">− {formatMoney(totals.extraDiscount)}</dd></div>}
            {totals.shipping > 0 && <div><dt>Envío</dt><dd className="num">+ {formatMoney(totals.shipping)}</dd></div>}
            {totals.homeService > 0 && <div><dt>Subida al domicilio</dt><dd className="num">+ {formatMoney(totals.homeService)}</dd></div>}
            {hasGifts && <div><dt>Gift cards</dt><dd className="num">− {formatMoney(giftValue)}</dd></div>}
            {totals.giftRounding > 0 && <div><dt>Redondeo del descuento</dt><dd className="num">− {formatMoney(totals.giftRounding)}</dd></div>}
          </dl>
        )}
        {totals && exchange && (
          <dl className={styles.breakdown}>
            {hasNewLines && <div><dt>Productos nuevos</dt><dd className="num">{formatMoney(totals.products)}</dd></div>}
            {totals.paymentDiscount > 0 && <div><dt>Descuento medio de pago{totals.paymentPct > 0 ? ` (${pct(totals.paymentPct)} sobre la diferencia)` : ''}</dt><dd className="num">− {formatMoney(totals.paymentDiscount)}</dd></div>}
            {extra && totals.extraDiscount > 0 && <div><dt>Descuento extra ({extra.name})</dt><dd className="num">− {formatMoney(totals.extraDiscount)}</dd></div>}
            {totals.shipping > 0 && <div><dt>Envío</dt><dd className="num">+ {formatMoney(totals.shipping)}</dd></div>}
            {totals.homeService > 0 && <div><dt>Subida al domicilio</dt><dd className="num">+ {formatMoney(totals.homeService)}</dd></div>}
            <div className={styles.bold}><dt>Se lleva</dt><dd className="num">{formatMoney(totals.total)}</dd></div>
            <div><dt>Vuelve</dt><dd className="num">− {formatMoney(totals.returnValue)}</dd></div>
            <div className={styles.bold}><dt>Neto</dt><dd className="num">{formatMoney(net)}</dd></div>
          </dl>
        )}
      </div>

      <div className={styles.payFooter}>
        <div className={styles.totalRow}>
          <span>{exchange ? (net < 0 ? 'A devolver' : 'A cobrar') : directorio ? 'Total (no se cobra)' : hasGifts ? 'A cobrar' : 'Total'}</span>
          <strong className={`${styles.total} num`}>{totals ? formatMoney(exchange ? Math.abs(net) : hasGifts ? due : totals.total) : '—'}</strong>
        </div>
        {confirmError && (
          <div className={styles.confirmError} role="alert">
            <p>{confirmError.message}</p>
            {confirmError.cashClosed && <button type="button" className="btn btn-secondary btn-sm" onClick={onGoCash}>Ir a Caja del día</button>}
          </div>
        )}
        {canConfirm && (
          <>
            {canInvoice ? (
              <div className={styles.confirmPair}>
                <button type="button" className="btn btn-primary btn-lg btn-block" disabled={confirmDisabled} onClick={() => onConfirm(true)}>
                  {confirming && confirmingWith === true ? 'Confirmando en Odoo…' : `Confirmar ${noun} con factura`}
                </button>
                <button type="button" className="btn btn-secondary btn-lg btn-block" disabled={confirmDisabled || noInvoiceBlocked} onClick={() => onConfirm(false)}>
                  {confirming && confirmingWith === false ? 'Confirmando en Odoo…' : `Confirmar ${noun} sin factura`}
                </button>
                {invoiceHint
                  ? <p className={styles.hint}>La compra que vuelve tenía factura: el cambio va con factura y ahí se aplica la nota de crédito</p>
                  : noInvoiceBlocked && <p className={styles.hint}>Sin factura: solo con efectivo</p>}
              </div>
            ) : (
              <button type="button" className="btn btn-primary btn-lg btn-block" disabled={confirmDisabled} onClick={() => onConfirm(order.status === 'error' ? undefined : false)}>
                {confirming ? 'Confirmando en Odoo…' : order.status === 'error' ? 'Reintentar confirmación' : `Confirmar ${noun}`}
              </button>
            )}
            {!confirming && allBlockers.length > 0 && (
              <ul className={styles.blockers} aria-label="Falta para confirmar">
                {allBlockers.map((b) => <li key={b}>{b}</li>)}
              </ul>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
