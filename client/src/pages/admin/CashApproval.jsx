import { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';
import { formatMoney } from '../../lib/labels.js';
import { formatDateTime } from '../../lib/format.js';
import { Chip, Notice } from '../../components/ui.jsx';
import styles from './admin.module.css';
import CashApprovalMp, { isMpApproved } from './CashApprovalMp.jsx';

// Cobros etapa 2: administración aprueba la caja cerrada y el POS manda a Odoo
// los gastos, retiros, movimientos entre cajas y la diferencia del cierre.
// Desde el 18/12/2026 el efectivo y Mercado Pago se aprueban por separado.
const BOXES = { fiscal: 'Caja con factura', internal: 'Caja sin factura' };
const EMPTY = { boxes: {}, categories: {}, differenceBox: null, registerSurplus: false };

export function approvalStatus(session) {
  if (session.status !== 'cerrada') return { label: 'Abierta', tone: 'pending' };
  const s = session.approval?.status;
  if (s === 'error') return { label: 'Error al mandar a Odoo', tone: 'removed' };
  if (s === 'aprobando') return { label: 'Aprobando…', tone: 'sent' };
  const cash = s === 'aprobada';
  const mp = isMpApproved(session);
  if (cash && mp) return { label: 'Aprobada', tone: 'done' };
  if (cash) return { label: 'Falta Mercado Pago', tone: 'sent' };
  if (mp) return { label: 'Falta efectivo', tone: 'sent' };
  return { label: 'Para aprobar', tone: 'pending' };
}

function Entries({ entries, withNames = false }) {
  if (!entries?.length) return <p className={styles.muted}>No hay nada para mandar a Odoo: la caja no tuvo gastos, retiros, movimientos entre cajas ni diferencia.</p>;
  return (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <thead>
          <tr><th>Operación</th><th>Diario</th><th>Debe</th><th>Haber</th><th className={styles.right}>Monto</th>{withNames && <th>Asiento</th>}</tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <tr key={e.key}>
              <td className={styles.wrapCell}>{e.label}</td>
              <td>{e.journalText ?? `Diario ${e.journalId}`}</td>
              <td>{e.debitText ?? '—'}</td>
              <td>{e.creditText ?? '—'}</td>
              <td className={`${styles.right} num`}>{formatMoney(e.amount)}</td>
              {withNames && <td>{e.name ?? '—'}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Manual({ items }) {
  if (!items?.length) return null;
  return (
    <div>
      <h4 className={styles.cardTitle}>Para cargar a mano en Odoo</h4>
      <ul>{items.map((t) => <li key={t}>{t}</li>)}</ul>
    </div>
  );
}

function Approved({ approval }) {
  return (
    <div className={styles.approval}>
      <h3 className={styles.cardTitle}>Efectivo <Chip tone="done">Aprobado</Chip></h3>
      <p className={styles.muted}>Aprobó {approval.approvedBy} el {formatDateTime(approval.approvedAt)}.</p>
      <Entries entries={approval.entries} withNames />
      {approval.surplus > 0 && <p><strong>Sobrante sin registrar:</strong> {formatMoney(approval.surplus)} (queda para revisar).</p>}
      <Manual items={approval.manual} />
    </div>
  );
}

// La aprobación de una caja cerrada: efectivo y Mercado Pago, cada uno con su OK.
export default function CashApproval({ session, methodName, onDone }) {
  if (session.status !== 'cerrada') return null;
  return (
    <>
      <CashApprovalCash session={session} onDone={onDone} />
      <CashApprovalMp session={session} methodName={methodName} onDone={onDone} />
    </>
  );
}

function CashApprovalCash({ session, onDone }) {
  const [decisions, setDecisions] = useState(session.approval?.decisions ?? EMPTY);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const key = JSON.stringify(decisions);

  useEffect(() => {
    if (session.status !== 'cerrada' || session.approval?.status === 'aprobada') return undefined;
    let alive = true;
    // Al cambiar una decisión se espera la vista previa nueva: no se aprueba con la anterior.
    setPreview(null);
    api(`/cash/sessions/${session.id}/preview`, { method: 'POST', body: { decisions } })
      .then((p) => { if (alive) { setPreview(p); setError(''); } })
      .catch((err) => { if (alive) setError(err.message); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.id, session.status, session.approval?.status, key]);

  if (session.status !== 'cerrada') return null;
  if (session.approval?.status === 'aprobada') return <Approved approval={session.approval} />;

  const set = (patch) => setDecisions((d) => ({ ...d, ...patch }));
  const setIn = (field, id, value) => setDecisions((d) => ({ ...d, [field]: { ...d[field], [id]: value } }));
  const options = preview?.expenseCategories ?? [];
  const known = new Set(options.map((c) => c.id));
  const active = (session.movements ?? []).filter((m) => !m.voidedAt && (m.type === 'gasto' || m.type === 'retiro'));
  const needBox = active.filter((m) => !m.box);
  const needCategory = active.filter((m) => m.type === 'gasto' && !known.has(m.category));
  const diff = preview?.summary?.difference ?? 0;
  // Cierre por caja (desde el 02/12): cada caja con su diferencia y su envío a administración.
  const perBox = Boolean(session.countedByBox);
  const byBox = preview?.summary?.byBox;

  async function approve() {
    setBusy(true);
    setError('');
    try {
      await api(`/cash/sessions/${session.id}/approve`, { method: 'POST', body: { decisions } });
      onDone?.();
    } catch (err) {
      setError(err.message);
      onDone?.();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.approval}>
      <h3 className={styles.cardTitle}>Efectivo</h3>
      <p className={styles.muted}>Al aprobar el efectivo, el POS registra en Odoo cada operación en el diario de la caja de la que sale la plata. Los cobros ya entraron a Odoo al confirmar cada venta. Si el efectivo del local todavía no llegó, se puede aprobar Mercado Pago primero.</p>
      {session.approval?.status === 'error' && <Notice kind="error">La última vez falló: {session.approval.error}. Lo que ya se mandó no se repite al reintentar{Object.keys(session.approval.steps ?? {}).length ? ', y se sigue con las mismas decisiones' : ''}.</Notice>}
      <Notice kind="error">{error}</Notice>

      {(needBox.length > 0 || needCategory.length > 0) && (
        <div className={styles.kv}>
          {needBox.map((m) => (
            <div key={`b${m.id}`}>
              <span>{m.type === 'gasto' ? 'Gasto' : 'Retiro'} "{m.concept}" ({formatMoney(m.amount)}): ¿de qué caja salió?</span>
              <select className="select" value={decisions.boxes[m.id] ?? ''} onChange={(e) => setIn('boxes', m.id, e.target.value)}>
                <option value="">Elegir…</option>
                {Object.entries(BOXES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
          ))}
          {needCategory.map((m) => (
            <div key={`c${m.id}`}>
              <span>Gasto "{m.concept}" ({formatMoney(m.amount)}): tipo de gasto</span>
              <select className="select" value={decisions.categories[m.id] ?? ''} onChange={(e) => setIn('categories', m.id, e.target.value)}>
                <option value="">Elegir…</option>
                {options.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </div>
          ))}
        </div>
      )}

      {perBox && byBox && (
        <div className={styles.kv}>
          {Object.entries(BOXES).map(([box, label]) => {
            const b = byBox[box];
            return (
              <div key={box}>
                <span><strong>{label}</strong>: tenía que haber {formatMoney(b.expected)}, contaron {formatMoney(b.counted)}, mandan a administración {formatMoney(b.sent)}, queda de fondo {formatMoney(b.remaining)}</span>
                <span className="num">{b.difference === 0 ? 'Sin diferencia' : `${b.difference < 0 ? 'Faltante' : 'Sobrante'} ${formatMoney(Math.abs(b.difference))}`}</span>
              </div>
            );
          })}
          {Object.values(byBox).some((b) => b.difference > 0) && (
            <div>
              <label>
                <input type="checkbox" checked={decisions.registerSurplus} onChange={(e) => set({ registerSurplus: e.target.checked })} /> El sobrante es real: registrarlo como ganancia
              </label>
              {!decisions.registerSurplus && <span className={styles.muted}>Si no, no se registra y queda para revisar.</span>}
            </div>
          )}
        </div>
      )}

      {!perBox && diff !== 0 && (
        <div className={styles.kv}>
          <div>
            <span><strong>{diff < 0 ? 'Faltante' : 'Sobrante'} de {formatMoney(Math.abs(diff))}</strong>{diff < 0 ? ' → Pérdida por diferencia de efectivo' : ''}</span>
            {diff > 0 && (
              <label>
                <input type="checkbox" checked={decisions.registerSurplus} onChange={(e) => set({ registerSurplus: e.target.checked })} /> Es real: registrarlo como ganancia
              </label>
            )}
          </div>
          {(diff < 0 || decisions.registerSurplus) && (
            <div>
              <span>¿De qué caja es la diferencia?</span>
              <select className="select" value={decisions.differenceBox ?? ''} onChange={(e) => set({ differenceBox: e.target.value || null })}>
                <option value="">Elegir…</option>
                {Object.entries(BOXES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
          )}
          {diff > 0 && !decisions.registerSurplus && <p className={styles.muted}>El sobrante no se registra: queda marcado para revisar (suele ser una venta o un gasto mal cargado).</p>}
        </div>
      )}

      <h4 className={styles.cardTitle}>Lo que se manda a Odoo</h4>
      {!preview && !error && <p className={styles.muted}>Calculando…</p>}
      {preview?.errors?.length > 0 && (
        <ul className={styles.muted}>{preview.errors.map((t) => <li key={t}>Falta: {t}</li>)}</ul>
      )}
      {preview && !preview.errors?.length && <Entries entries={preview.entries} />}
      <Manual items={preview?.manual} />

      <div className={styles.toolbar}>
        <button type="button" className="btn btn-primary" disabled={busy || !preview || preview.errors?.length > 0} onClick={approve}>
          {busy ? 'Mandando a Odoo…' : session.approval?.status === 'error' ? 'Reintentar' : 'Aprobar efectivo y mandar a Odoo'}
        </button>
      </div>
    </div>
  );
}
