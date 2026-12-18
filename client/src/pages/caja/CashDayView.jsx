import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api.js';
import { formatMoney, formatUsd } from '../../lib/labels.js';
import { formatDateTime, formatTime, round2 } from '../../lib/format.js';
import { Chip, Notice } from '../../components/ui.jsx';
import { parseMoney } from './money.js';
import CashExportButton from '../../components/CashExportButton.jsx';
import styles from './caja.module.css';

const REFRESH_MS = 15 * 1000;
const EXPENSE_SHORTCUTS = ['Comida', 'Librería', 'Limpieza', 'Transporte'];
const TYPE_LABELS = { gasto: 'Gasto', retiro: 'Retiro', ingreso_usd: 'Dólares', traspaso: 'Entre cajas' };
// Movimiento entre la caja con factura y la sin factura: no saca plata del cajón.
const DIRECTIONS = { a_interna: 'Con factura → sin factura', a_fiscal: 'Sin factura → con factura' };
// Gasto y retiro: el cajero elige de qué caja sale la plata.
const BOXES = { fiscal: 'Caja con factura', internal: 'Caja sin factura' };
const OUTFLOWS = ['gasto', 'retiro'];
const boxText = (m) => (OUTFLOWS.includes(m.type) ? ` · ${BOXES[m.box] ?? 'Sin caja asignada'}` : '');
const movementSign = (m) => (m.type === 'ingreso_usd' || m.type === 'traspaso' ? '' : '− ');
const BOX_ORDER = ['fiscal', 'internal'];
// Fondo automático: lo que quedó en cada caja en el último cierre (contado − enviado).
const carryOf = (last) => (last?.countedByBox ? Object.fromEntries(BOX_ORDER.map((b) => [b, round2((last.countedByBox[b] ?? 0) - (last.sentByBox?.[b] ?? 0))])) : null);
const usd = formatUsd;

function diffText(diff) {
  if (diff === 0) return 'Cierra justo';
  return `${diff > 0 ? '+ ' : ''}${formatMoney(diff)} ${diff < 0 ? '(falta)' : '(sobra)'}`;
}
function usdDiffText(diff) {
  if (diff === 0) return 'Cierra justo';
  return `${diff > 0 ? '+' : '−'} ${usd(Math.abs(diff))} ${diff < 0 ? '(falta)' : '(sobra)'}`;
}

// Resumen del día: un renglón por medio de pago (con las cuotas debajo), el total
// y el efectivo que tiene que haber en la caja.
function Summary({ summary, config }) {
  const methodRows = useMemo(() => {
    const known = (config.paymentMethods ?? []).map((m) => m.id);
    const ids = [...known, ...Object.keys(summary.byMethod ?? {}).filter((id) => !known.includes(id))];
    return ids.filter((id) => summary.byMethod?.[id] != null || known.includes(id));
  }, [config, summary]);
  const methodById = new Map((config.paymentMethods ?? []).map((m) => [m.id, m]));
  const refundIds = Object.keys(summary.refundsByMethod ?? {}).filter((id) => summary.refundsByMethod[id] > 0);

  return (
    <dl className={styles.summary}>
      <div><dt>Fondo inicial</dt><dd className="num">{formatMoney(summary.openingCash)}</dd></div>
      {methodRows.map((id) => {
        const m = methodById.get(id);
        const details = Object.entries(summary.byDetail ?? {}).filter(([key]) => key.startsWith(`${id}:`));
        return (
          <div key={id} className={styles.summaryGroup}>
            <div><dt>Ventas · {m?.label ?? id}</dt><dd className="num">{formatMoney(summary.byMethod?.[id] ?? 0)}</dd></div>
            {details.map(([key, amount]) => {
              const detailId = key.slice(id.length + 1);
              return <div key={key} className={styles.summarySub}><dt>{m?.details?.find((d) => d.id === detailId)?.label ?? detailId}</dt><dd className="num">{formatMoney(amount)}</dd></div>;
            })}
          </div>
        );
      })}
      {refundIds.map((id) => (
        <div key={`refund-${id}`}><dt>Reintegros · {methodById.get(id)?.label ?? id}</dt><dd className="num">− {formatMoney(summary.refundsByMethod[id])}</dd></div>
      ))}
      {refundIds.length > 0 && <div><dt>Total de reintegros</dt><dd className="num">− {formatMoney(summary.refundsTotal)}</dd></div>}
      <div className={styles.summaryTotal}>
        <dt>
          Total vendido{' '}
          <span className={styles.muted}>({summary.sales} {summary.sales === 1 ? 'venta' : 'ventas'}{summary.annulled ? `, ${summary.annulled} anulada${summary.annulled === 1 ? '' : 's'}` : ''})</span>
        </dt>
        <dd className="num">{formatMoney(summary.total)}</dd>
      </div>
      {summary.creditsIssued > 0 && (
        <div className={styles.summarySub}><dt>Saldos emitidos <span className={styles.muted}>(no es plata)</span></dt><dd className="num">{formatMoney(summary.creditsIssued)}</dd></div>
      )}
      {summary.creditsUsed > 0 && (
        <div className={styles.summarySub}><dt>Saldos usados <span className={styles.muted}>(no es plata)</span></dt><dd className="num">{formatMoney(summary.creditsUsed)}</dd></div>
      )}
      {summary.returns > 0 && <div><dt>Devoluciones y cambios</dt><dd className="num">{summary.returns}</dd></div>}
      <div><dt>Gastos en efectivo</dt><dd className="num">− {formatMoney(summary.expenses)}</dd></div>
      <div><dt>Retiros de dinero</dt><dd className="num">− {formatMoney(summary.withdrawals)}</dd></div>
      {summary.usd?.amount > 0 && (
        <div><dt>Dólares recibidos <span className={styles.muted}>(no suman al efectivo en pesos)</span></dt><dd className="num">{usd(summary.usd.amount)} ≈ {formatMoney(summary.usd.pesos)}</dd></div>
      )}
      <div className={styles.summaryCash}>
        <dt>Efectivo que tiene que haber <span className={styles.muted}>(fondo + ventas en efectivo − reintegros en efectivo − gastos − retiros)</span></dt>
        <dd className="num">{formatMoney(summary.expectedCash)}</dd>
      </div>
      {summary.byBox && (
        <>
          {BOX_ORDER.map((box) => (
            <div key={box} className={styles.summarySub}>
              <dt>Tiene que haber en la {BOXES[box].toLowerCase()} <span className={styles.muted}>(fondo {formatMoney(summary.byBox[box].opening)} + ventas ± entre cajas − gastos − retiros)</span></dt>
              <dd className="num">{formatMoney(summary.byBox[box].expected)}</dd>
            </div>
          ))}
          {summary.boxes.unassigned > 0 && (
            <div className={styles.summarySub}>
              <dt>Gastos y retiros sin caja asignada <span className={styles.muted}>(cargados antes de elegir caja)</span></dt>
              <dd className="num">− {formatMoney(summary.boxes.unassigned)}</dd>
            </div>
          )}
        </>
      )}
      {summary.countedCash != null && (
        <>
          <div><dt>Efectivo contado</dt><dd className="num">{formatMoney(summary.countedCash)}</dd></div>
          <div><dt>Diferencia</dt><dd className={`num ${summary.difference === 0 ? styles.diffOk : styles.diffBad}`}>{diffText(summary.difference)}</dd></div>
        </>
      )}
    </dl>
  );
}

function Movements({ movements, busy, voidId, onAskVoid, onVoid, onCancelVoid }) {
  if (!movements?.length) return <p className={styles.muted}>Sin movimientos.</p>;
  return (
    <ul className={styles.movements}>
      {movements.map((m) => (
        <li key={m.id} className={`${styles.movement} ${m.voidedAt ? styles.voided : ''}`}>
          <span className={styles.movementType}>{TYPE_LABELS[m.type] ?? m.type}</span>
          <span className={styles.movementText}>
            {m.concept}
            <span className={styles.muted}>
              {boxText(m)} · {formatTime(m.at)} · {m.by}
              {m.type === 'ingreso_usd' ? ` · ${usd(m.usdAmount)} a ${formatMoney(m.rate)}` : ''}
              {m.voidedAt ? ` · anulado por ${m.voidedBy}` : ''}
            </span>
          </span>
          <span className="num">{movementSign(m)}{formatMoney(m.amount)}</span>
          {onVoid && !m.voidedAt && (voidId === m.id ? (
            <span className={styles.rowActions}>
              <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={() => onVoid(m)}>Sí, anular</button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={onCancelVoid}>No</button>
            </span>
          ) : (
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => onAskVoid(m.id)}>Anular</button>
          ))}
        </li>
      ))}
    </ul>
  );
}

// Transferencias del local que todavía no están acreditadas en Mercado Pago
// (ventas confirmadas como pendientes): para llamar al cliente antes del plazo.
const PENDING_TRANSFER_STATUS = {
  pendiente: { tone: 'pending', label: 'Pendiente de acreditación' },
  dudoso: { tone: 'sent', label: 'Dudosa' },
  no_encontrado: { tone: 'removed', label: 'No encontrada' },
};
function PendingTransfers({ rows }) {
  if (!rows?.length) return null;
  return (
    <section className={styles.card}>
      <h2 className={styles.cardTitle}>Transferencias pendientes</h2>
      <p className={styles.muted}>Ventas confirmadas con la transferencia sin acreditar en Mercado Pago. Si se pasa el plazo, llamá al cliente.</p>
      <ul className={styles.movements}>
        {rows.map((r) => {
          const meta = PENDING_TRANSFER_STATUS[r.status] ?? { tone: 'neutral', label: r.status };
          return (
            <li key={`${r.orderId}:${r.key}`} className={styles.pendingTransfer}>
              <Chip tone={meta.tone}>{meta.label}</Chip>
              <span className={styles.movementText}>
                <strong>{r.number}</strong> · {r.customer?.name || 'Sin nombre'}
                {r.customer?.phone ? ` · ${r.customer.phone}` : ''}
                <span className={styles.muted}>{r.label && r.label !== 'Transferencia' ? ` · ${r.label}` : ''}{r.deadline ? ` · Plazo: ${formatDateTime(r.deadline)}` : ''}</span>
              </span>
              <span className="num">{r.amount != null ? formatMoney(r.amount) : '—'}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// Caja del día: abrir con el fondo, resumen por medio de pago, gastos / retiros /
// dólares, observación y cierre contando el efectivo.
export default function CashDayView({ config, scope, onChanged }) {
  const withScope = scope ? { localId: scope } : {};
  const [current, setCurrent] = useState(null); // { session, summary, lastClosed }
  const [error, setError] = useState('');
  const [notice, setNotice] = useState({ kind: 'success', text: '' });
  const [opening, setOpening] = useState({ fiscal: '', internal: '' });
  // Cierre por caja: lo contado y lo que se manda a administración de cada una.
  const [counted, setCounted] = useState({ fiscal: '', internal: '' });
  const [sent, setSent] = useState({ fiscal: '', internal: '' });
  // Dólares contados por caja (ventas en Efectivo USD): se mandan todos a administración.
  const [countedUsd, setCountedUsd] = useState({ fiscal: '', internal: '' });
  const [confirmClose, setConfirmClose] = useState(false);
  const [notes, setNotes] = useState('');
  const [movement, setMovement] = useState({ type: 'gasto', concept: '', amount: '', usdAmount: '', rate: '', direction: 'a_interna', box: '', category: '' });
  // Tipos de gasto (cada uno con su cuenta en Odoo): lista cerrada de la configuración.
  const categories = config?.settings?.expenseCategories ?? [];
  const [voidId, setVoidId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [closed, setClosed] = useState(null); // resumen de la caja recién cerrada
  // El refresco no pisa la observación mientras se está escribiendo.
  const notesDirty = useRef(false);
  const seq = useRef(0);

  const [pendingTransfers, setPendingTransfers] = useState([]);

  const load = useCallback(async () => {
    const id = ++seq.current;
    const qs = scope ? `?localId=${encodeURIComponent(scope)}` : '';
    // Las transferencias pendientes no frenan la caja: si fallan, la lista queda como estaba.
    api(`/orders/mp-pending${qs}`).then((rows) => { if (id === seq.current) setPendingTransfers(rows ?? []); }).catch(() => {});
    try {
      const cur = await api(`/cash/current${qs}`);
      if (id !== seq.current) return;
      setCurrent(cur);
      if (!notesDirty.current) setNotes(cur.session?.notes ?? '');
      setError('');
    } catch (err) {
      if (id === seq.current) setError(`No se pudo cargar la caja: ${err.message}`);
    }
  }, [scope]);

  useEffect(() => {
    load();
    const interval = setInterval(load, REFRESH_MS);
    return () => clearInterval(interval);
  }, [load]);

  async function run(request, successText) {
    setBusy(true);
    setNotice({ kind: 'success', text: '' });
    try {
      const result = await request();
      await load();
      if (successText) setNotice({ kind: 'success', text: successText });
      return result ?? true;
    } catch (err) {
      setNotice({ kind: 'error', text: err.message });
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function openCash(e) {
    e.preventDefault();
    const carry = carryOf(current?.lastClosed);
    const body = { ...withScope };
    let total;
    if (carry) total = round2(carry.fiscal + carry.internal);
    else {
      const f = parseMoney(opening.fiscal);
      const i = parseMoney(opening.internal);
      if (!f.ok || !i.ok) { setNotice({ kind: 'error', text: 'Escribí el fondo de cada caja en pesos (puede ser 0), por ejemplo 20.000' }); return; }
      body.openingByBox = { fiscal: f.value, internal: i.value };
      total = round2(f.value + i.value);
    }
    const ok = await run(() => api('/cash/open', { method: 'POST', body }), `Caja abierta con ${formatMoney(total)} de fondo. Ya se pueden confirmar ventas.`);
    if (!ok) return;
    setOpening({ fiscal: '', internal: '' });
    setClosed(null);
    notesDirty.current = false;
    onChanged?.();
  }

  async function addMovement(e) {
    e.preventDefault();
    const { type, concept } = movement;
    const body = { type, concept: concept.trim() };
    if (OUTFLOWS.includes(type) && !BOXES[movement.box]) { setNotice({ kind: 'error', text: 'Elegí de qué caja sale la plata: con factura o sin factura.' }); return; }
    if (type === 'gasto' && categories.length && !categories.some((c) => c.id === movement.category)) { setNotice({ kind: 'error', text: 'Elegí el tipo de gasto.' }); return; }
    if (type === 'gasto' && !categories.length && !body.concept) { setNotice({ kind: 'error', text: 'Escribí en qué se gastó (ej. comida, librería).' }); return; }
    if (type === 'gasto' && categories.length) body.category = movement.category;
    if (type === 'ingreso_usd') {
      const dollars = parseMoney(movement.usdAmount);
      const rate = parseMoney(movement.rate);
      if (!dollars.ok || dollars.value <= 0) { setNotice({ kind: 'error', text: 'Escribí el monto en dólares.' }); return; }
      if (!rate.ok || rate.value <= 0) { setNotice({ kind: 'error', text: 'Escribí la cotización del dólar.' }); return; }
      body.usdAmount = dollars.value;
      body.rate = rate.value;
    } else {
      const amount = parseMoney(movement.amount);
      if (!amount.ok || amount.value <= 0) { setNotice({ kind: 'error', text: type === 'traspaso' ? 'Escribí el monto que pasa de una caja a la otra.' : 'Escribí el monto que sale de la caja.' }); return; }
      body.amount = amount.value;
      if (type === 'traspaso') body.direction = movement.direction;
      if (OUTFLOWS.includes(type)) body.box = movement.box;
    }
    const ok = await run(() => api('/cash/movements', { method: 'POST', body: { ...body, ...withScope } }), `${TYPE_LABELS[type]} registrado.`);
    if (ok) setMovement((m) => ({ ...m, concept: '', amount: '', usdAmount: '', rate: '', box: '', category: '' }));
  }

  async function voidMovement(m) {
    setVoidId(null);
    await run(() => api(`/cash/movements/${m.id}/void`, { method: 'POST', body: scope ? { localId: scope } : undefined }), 'Movimiento anulado.');
  }

  async function saveNotes() {
    const ok = await run(() => api('/cash/notes', { method: 'PATCH', body: { notes, ...withScope } }), 'Observación guardada.');
    if (ok) notesDirty.current = false;
  }

  async function closeCash() {
    if (!closeForm.ready) { setNotice({ kind: 'error', text: closeForm.problem }); setConfirmClose(false); return; }
    // La observación viaja con el cierre aunque no se haya guardado aparte.
    const usdPart = closeForm.countedUsd ? { countedUsdByBox: closeForm.countedUsd } : {};
    const result = await run(() => api('/cash/close', { method: 'POST', body: { countedByBox: closeForm.counted, sentByBox: closeForm.sent, ...usdPart, notes, ...withScope } }));
    setConfirmClose(false);
    if (!result || result === true) return;
    setClosed(result.summary ?? null);
    setCounted({ fiscal: '', internal: '' });
    setSent({ fiscal: '', internal: '' });
    setCountedUsd({ fiscal: '', internal: '' });
    notesDirty.current = false;
    setNotes('');
    onChanged?.();
  }

  const session = current?.session;
  const summary = current?.summary;
  const lastClosed = current?.lastClosed;
  const carry = carryOf(lastClosed);
  const usdExpectedOf = (box) => summary?.usdByBox?.[box]?.expected ?? 0;
  // Cierre: cada caja con lo contado y lo que se manda (puede ser 0, no más que lo contado).
  const closeForm = (() => {
    const c = Object.fromEntries(BOX_ORDER.map((b) => [b, parseMoney(counted[b])]));
    const e = Object.fromEntries(BOX_ORDER.map((b) => [b, parseMoney(sent[b])]));
    const missing = BOX_ORDER.find((b) => !c[b].ok || !e[b].ok);
    const over = BOX_ORDER.find((b) => c[b].ok && e[b].ok && e[b].value > c[b].value);
    // Dólares: solo si alguna caja tiene que tener; una caja sin dólares y sin nada escrito va en 0.
    const withUsd = BOX_ORDER.some((b) => usdExpectedOf(b) > 0);
    const u = Object.fromEntries(BOX_ORDER.map((b) => [b, countedUsd[b].trim() === '' && usdExpectedOf(b) === 0 ? { ok: true, value: 0 } : parseMoney(countedUsd[b])]));
    const usdMissing = withUsd ? BOX_ORDER.find((b) => !u[b].ok) : null;
    const problem = missing ? `Escribí lo contado y lo que se manda a administración de la ${BOXES[missing].toLowerCase()} (puede ser 0).`
      : over ? `No podés mandar más de lo que contaste en la ${BOXES[over].toLowerCase()}.`
        : usdMissing ? `Escribí los dólares contados en la ${BOXES[usdMissing].toLowerCase()} (puede ser 0).` : '';
    return {
      ready: !problem, problem, parsed: c, parsedSent: e, parsedUsd: u,
      counted: Object.fromEntries(BOX_ORDER.map((b) => [b, c[b].value])), sent: Object.fromEntries(BOX_ORDER.map((b) => [b, e[b].value])),
      countedUsd: withUsd ? Object.fromEntries(BOX_ORDER.map((b) => [b, u[b].value])) : null,
    };
  })();

  return (
    <div className={`${styles.view} ${styles.cashView}`}>
      <header className={styles.viewHead}><h1 className={styles.viewTitle}>Caja del día</h1></header>
      <Notice kind="error">{error}</Notice>
      <Notice kind={notice.kind} onClose={notice.text ? () => setNotice({ kind: 'success', text: '' }) : undefined}>{notice.text}</Notice>
      <PendingTransfers rows={pendingTransfers} />

      {closed && !session && (
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>Caja cerrada</h2>
          <p>Total vendido {formatMoney(closed.total)}.</p>
          {closed.byBox?.fiscal?.counted != null ? BOX_ORDER.map((box) => (
            <p key={box} className="num">
              {BOXES[box]}: <span className={closed.byBox[box].difference === 0 ? styles.diffOk : styles.diffBad}>diferencia {diffText(closed.byBox[box].difference)}</span>
              {' '}· mandan {formatMoney(closed.byBox[box].sent)} · queda de fondo {formatMoney(closed.byBox[box].remaining)}
            </p>
          )) : <p className={`num ${closed.difference === 0 ? styles.diffOk : styles.diffBad}`}>Diferencia de efectivo: {diffText(closed.difference)}</p>}
          {BOX_ORDER.filter((box) => closed.usdByBox?.[box]?.difference != null && (closed.usdByBox[box].expected > 0 || closed.usdByBox[box].counted > 0)).map((box) => (
            <p key={`usd-${box}`} className="num">
              Dólares de la {BOXES[box].toLowerCase()}: <span className={closed.usdByBox[box].difference === 0 ? styles.diffOk : styles.diffBad}>diferencia {usdDiffText(closed.usdByBox[box].difference)}</span>
            </p>
          ))}
        </section>
      )}

      {current && !session && (
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>La caja está cerrada</h2>
          <p className={styles.muted}>Abrila para empezar el día: sin caja abierta no se pueden confirmar ventas.</p>
          {lastClosed && (
            <>
              <p>Último cierre ({formatDateTime(lastClosed.closedAt)}): efectivo contado <strong className="num">{formatMoney(lastClosed.countedCash)}</strong>.</p>
              <p><CashExportButton sessionId={lastClosed.id} label="Descargar detalle del último cierre (Excel)" /></p>
            </>
          )}
          <form className={styles.inlineForm} onSubmit={openCash}>
            {carry ? (
              <p>Fondo de cada caja (lo que quedó en el último cierre): con factura <strong className="num">{formatMoney(carry.fiscal)}</strong> · sin factura <strong className="num">{formatMoney(carry.internal)}</strong>.</p>
            ) : BOX_ORDER.map((box) => (
              <label key={box} className="field">
                <span className="field-label">Fondo de la {BOXES[box].toLowerCase()}</span>
                <input className="input num" inputMode="decimal" placeholder="Ej. 20.000" value={opening[box]} onChange={(e) => setOpening((o) => ({ ...o, [box]: e.target.value }))} autoFocus={box === 'fiscal'} />
              </label>
            ))}
            <button type="submit" className="btn btn-primary btn-lg" disabled={busy}>{busy ? 'Abriendo…' : 'Abrir caja'}</button>
          </form>
        </section>
      )}

      {session && summary && (
        <>
          <section className={styles.card}>
            <h2 className={styles.cardTitle}>Caja abierta</h2>
            <p className={styles.muted}>Desde {formatDateTime(session.openedAt)} · abrió {session.openedBy}</p>
            <p><CashExportButton sessionId={session.id} label="Descargar detalle de la caja (Excel)" /></p>
            <Summary summary={summary} config={config} />
          </section>

          <section className={styles.card}>
            <h2 className={styles.cardTitle}>Movimientos</h2>
            <form className={styles.movementForm} onSubmit={addMovement}>
              <div className={styles.segmented} role="radiogroup" aria-label="Tipo de movimiento">
                {Object.entries(TYPE_LABELS).map(([value, label]) => (
                  <button key={value} type="button" role="radio" aria-checked={movement.type === value} className={movement.type === value ? styles.segmentOn : ''} onClick={() => setMovement((m) => ({ ...m, type: value }))}>
                    {value === 'retiro' ? 'Retiro de dinero' : value === 'ingreso_usd' ? 'Ingreso en dólares' : value === 'traspaso' ? 'Entre cajas' : label}
                  </button>
                ))}
              </div>
              {movement.type === 'traspaso' && (
                <div className={styles.segmented} role="radiogroup" aria-label="Entre qué cajas">
                  {Object.entries(DIRECTIONS).map(([value, label]) => (
                    <button key={value} type="button" role="radio" aria-checked={movement.direction === value} className={movement.direction === value ? styles.segmentOn : ''} onClick={() => setMovement((m) => ({ ...m, direction: value }))}>
                      {label}
                    </button>
                  ))}
                </div>
              )}
              {OUTFLOWS.includes(movement.type) && (
                <div className={styles.segmented} role="radiogroup" aria-label="De qué caja sale la plata">
                  {Object.entries(BOXES).map(([value, label]) => (
                    <button key={value} type="button" role="radio" aria-checked={movement.box === value} className={movement.box === value ? styles.segmentOn : ''} onClick={() => setMovement((m) => ({ ...m, box: value }))}>
                      Sale de: {label}
                    </button>
                  ))}
                </div>
              )}
              {movement.type === 'gasto' && categories.length > 0 && (
                <div className={styles.segmented} role="radiogroup" aria-label="Tipo de gasto">
                  {categories.map((c) => (
                    <button key={c.id} type="button" role="radio" aria-checked={movement.category === c.id} className={movement.category === c.id ? styles.segmentOn : ''} onClick={() => setMovement((m) => ({ ...m, category: c.id }))}>
                      {c.label}
                    </button>
                  ))}
                </div>
              )}
              {movement.type === 'gasto' && !categories.length && (
                <div className={styles.rowActions}>
                  {EXPENSE_SHORTCUTS.map((c) => (
                    <button key={c} type="button" className={`btn btn-sm ${movement.concept === c ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setMovement((m) => ({ ...m, concept: c }))}>{c}</button>
                  ))}
                </div>
              )}
              <div className={styles.inlineForm}>
                <label className="field">
                  <span className="field-label">{movement.type === 'gasto' && !categories.length ? 'Concepto' : 'Detalle (opcional)'}</span>
                  <input className="input" maxLength={120} value={movement.concept} onChange={(e) => setMovement((m) => ({ ...m, concept: e.target.value }))} />
                </label>
                {movement.type === 'ingreso_usd' ? (
                  <>
                    <label className="field">
                      <span className="field-label">Monto en US$</span>
                      <input className="input num" inputMode="decimal" value={movement.usdAmount} onChange={(e) => setMovement((m) => ({ ...m, usdAmount: e.target.value }))} />
                    </label>
                    <label className="field">
                      <span className="field-label">Cotización ($ por US$)</span>
                      <input className="input num" inputMode="decimal" value={movement.rate} onChange={(e) => setMovement((m) => ({ ...m, rate: e.target.value }))} />
                    </label>
                  </>
                ) : (
                  <label className="field">
                    <span className="field-label">Monto ($)</span>
                    <input className="input num" inputMode="decimal" value={movement.amount} onChange={(e) => setMovement((m) => ({ ...m, amount: e.target.value }))} />
                  </label>
                )}
                <button type="submit" className="btn btn-secondary btn-lg" disabled={busy}>Registrar</button>
              </div>
            </form>
            <Movements movements={session.movements} busy={busy} voidId={voidId} onAskVoid={setVoidId} onVoid={voidMovement} onCancelVoid={() => setVoidId(null)} />
          </section>

          <section className={styles.card}>
            <h2 className={styles.cardTitle}>Observación de la caja</h2>
            <textarea className="input" rows={2} maxLength={1000} value={notes} placeholder="Ej. faltante explicado, cambio que se pidió…" onChange={(e) => { notesDirty.current = true; setNotes(e.target.value); }} />
            <div><button type="button" className="btn btn-secondary btn-sm" disabled={busy || notes === (session.notes ?? '')} onClick={saveNotes}>Guardar observación</button></div>
          </section>

          <section className={styles.card}>
            <h2 className={styles.cardTitle}>Cerrar la caja</h2>
            <p className={styles.muted}>Contá cada caja por separado y escribí cuánto mandás a administración de cada una. Lo que queda es el fondo de mañana.</p>
            {BOX_ORDER.map((box) => {
              const b = summary.byBox?.[box];
              const c = closeForm.parsed[box];
              const e = closeForm.parsedSent[box];
              const diff = b && c.ok ? round2(c.value - b.expected) : null;
              const usdExpected = usdExpectedOf(box);
              const showUsd = usdExpected > 0 || countedUsd[box] !== '';
              const u = closeForm.parsedUsd[box];
              const usdDiff = showUsd && countedUsd[box].trim() !== '' && u.ok ? round2(u.value - usdExpected) : null;
              return (
                <Fragment key={box}>
                <div className={styles.inlineForm}>
                  <label className="field">
                    <span className="field-label">Contado en la {BOXES[box].toLowerCase()}</span>
                    <input className="input num" inputMode="decimal" value={counted[box]} placeholder={`Tendría que haber ${formatMoney(b?.expected ?? 0)}`} onChange={(ev) => { setCounted((x) => ({ ...x, [box]: ev.target.value })); setConfirmClose(false); }} />
                  </label>
                  <label className="field">
                    <span className="field-label">Mandan a administración</span>
                    <input className="input num" inputMode="decimal" value={sent[box]} placeholder="0" onChange={(ev) => { setSent((x) => ({ ...x, [box]: ev.target.value })); setConfirmClose(false); }} />
                  </label>
                  <p className="num">
                    {diff != null && <span className={diff === 0 ? styles.diffOk : styles.diffBad}>Diferencia: {diffText(diff)}</span>}
                    {c.ok && e.ok && <span className={styles.muted}> · Queda de fondo: {formatMoney(round2(c.value - e.value))}</span>}
                  </p>
                </div>
                {showUsd && (
                  <div className={styles.inlineForm}>
                    <p className="num">Dólares que tiene que haber: <strong>{usd(usdExpected)}</strong> <span className={styles.muted}>({BOXES[box].toLowerCase()})</span></p>
                    <label className="field">
                      <span className="field-label">Dólares contados (US$)</span>
                      <input className="input num" inputMode="decimal" value={countedUsd[box]} placeholder={`Tendría que haber ${usd(usdExpected)}`} onChange={(ev) => { setCountedUsd((x) => ({ ...x, [box]: ev.target.value })); setConfirmClose(false); }} />
                    </label>
                    <p className="num">{usdDiff != null && <span className={usdDiff === 0 ? styles.diffOk : styles.diffBad}>Diferencia: {usdDiffText(usdDiff)}</span>}</p>
                  </div>
                )}
                </Fragment>
              );
            })}
            {!confirmClose ? (
              <div><button type="button" className="btn btn-danger btn-lg" disabled={busy || !closeForm.ready} onClick={() => setConfirmClose(true)}>Cerrar caja</button></div>
            ) : (
              <div className={styles.confirmBox} role="alertdialog" aria-label="Cerrar la caja">
                <p>¿Cerrar la caja? Con factura: contado {formatMoney(closeForm.counted.fiscal)}, mandan {formatMoney(closeForm.sent.fiscal)}. Sin factura: contado {formatMoney(closeForm.counted.internal)}, mandan {formatMoney(closeForm.sent.internal)}.{closeForm.countedUsd ? ` Dólares contados: con factura ${usd(closeForm.countedUsd.fiscal)}, sin factura ${usd(closeForm.countedUsd.internal)}.` : ''} Después no se pueden confirmar ventas hasta abrir una nueva.</p>
                <div className={styles.rowActions}>
                  <button type="button" className="btn btn-secondary" onClick={() => setConfirmClose(false)}>No, volver</button>
                  <button type="button" className="btn btn-danger" disabled={busy} onClick={closeCash}>{busy ? 'Cerrando…' : 'Sí, cerrar caja'}</button>
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
