import { useState } from 'react';
import { api } from '../../lib/api.js';
import { formatMoney } from '../../lib/labels.js';
import { formatDateTime } from '../../lib/format.js';
import { Chip, EmptyState, Notice } from '../../components/ui.jsx';
import styles from './admin.module.css';

// Reintegros de las devoluciones: la caja pide, administración aprueba.
// Los de Mercado Pago salen por la API con un clic; el resto se hace a mano y se marca hecho.
const STATUS = {
  por_aprobar: { label: 'Por aprobar', tone: 'sent' },
  devolviendo: { label: 'Devolviendo', tone: 'pending' },
  devuelto: { label: 'Devuelto', tone: 'done' },
  conciliado: { label: 'Conciliado en Odoo', tone: 'done' },
  a_mano: { label: 'A mano', tone: 'removed' },
  hecho: { label: 'Hecho', tone: 'neutral' },
};
const FILTERS = [
  { value: 'default', label: 'Por aprobar y a mano', status: 'por_aprobar,a_mano' },
  { value: 'todos', label: 'Todos', status: '' },
  { value: 'por_aprobar', label: 'Por aprobar', status: 'por_aprobar' },
  { value: 'devolviendo', label: 'Devolviendo', status: 'devolviendo' },
  { value: 'a_mano', label: 'A mano', status: 'a_mano' },
  { value: 'devuelto', label: 'Devueltos', status: 'devuelto' },
  { value: 'conciliado', label: 'Conciliados', status: 'conciliado' },
  { value: 'hecho', label: 'Hechos', status: 'hecho' },
];

const todayArt = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());

function RefundActions({ row, mpRefunds, onDone }) {
  const [mode, setMode] = useState(null); // 'approve' | 'reject' | 'done'
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const base = `/admin/refunds/${encodeURIComponent(row.orderId)}`;
  const canApprove = row.status === 'por_aprobar' && row.paymentId && mpRefunds;

  async function run(path, body, message) {
    setBusy(true);
    setError('');
    try {
      await api(path, { method: 'POST', body });
      onDone(message);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }
  const approve = () => run(`${base}/approve`, { paymentId: row.paymentId }, `Reintegro de ${row.number} enviado a Mercado Pago.`);
  const submitText = (e) => {
    e.preventDefault();
    if (!text.trim()) { setError(mode === 'reject' ? 'Escribí el motivo' : 'Escribí una nota'); return; }
    if (mode === 'reject') run(`${base}/reject`, { paymentId: row.paymentId ?? row.key, reason: text.trim() }, `Reintegro de ${row.number} rechazado: queda a mano.`);
    else run(`${base}/done`, { key: row.key, note: text.trim() }, `Reintegro de ${row.number} marcado como hecho.`);
  };
  const close = () => { setMode(null); setText(''); setError(''); };

  const canReject = row.status === 'por_aprobar';
  const canDone = row.status === 'a_mano';
  if (!canApprove && !canReject && !canDone) return null;

  return (
    <div className={styles.creditDetail}>
      {!mode && (
        <div className={styles.toolbar}>
          {canApprove && <button type="button" className="btn btn-primary btn-sm" onClick={() => setMode('approve')}>Devolver por Mercado Pago</button>}
          {canReject && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setMode('reject')}>Rechazar</button>}
          {canDone && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setMode('done')}>Marcar hecho</button>}
        </div>
      )}
      {mode === 'approve' && (
        <div className={styles.destBox}>
          <strong>Se le devuelven {formatMoney(row.amount)} a {row.customer?.name || 'el cliente'} en {row.methodLabel} (op. {row.paymentId}). No se puede deshacer.</strong>
          <div className={styles.toolbar}>
            <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={approve}>{busy ? 'Devolviendo…' : 'Confirmar devolución'}</button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={close}>Cancelar</button>
          </div>
        </div>
      )}
      {(mode === 'reject' || mode === 'done') && (
        <form className={styles.destBox} onSubmit={submitText}>
          <label className="field">
            <span className="field-label">{mode === 'reject' ? 'Motivo *' : 'Nota *'}</span>
            <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder={mode === 'reject' ? 'Ej.: la devolución se cargó mal' : 'Ej.: transferido por el panel de Mercado Pago'} />
          </label>
          <div className={styles.toolbar}>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>{busy ? 'Guardando…' : mode === 'reject' ? 'Rechazar' : 'Marcar hecho'}</button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={close}>Cancelar</button>
          </div>
        </form>
      )}
      <Notice kind="error">{error}</Notice>
    </div>
  );
}

export default function RefundsTab({ list, filter, setFilter, from, setFrom, to, setTo, localName, mpRefunds, onDone }) {
  const [openId, setOpenId] = useState(null);
  const rows = list.items;
  return (
    <>
      <div className={styles.toolbar}>
        <select className="select" aria-label="Estado" value={filter} onChange={(e) => setFilter(e.target.value)}>
          {FILTERS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
        </select>
        <input className="input" type="date" aria-label="Desde" value={from} max={todayArt()} onChange={(e) => setFrom(e.target.value)} />
        <input className="input" type="date" aria-label="Hasta" value={to} max={todayArt()} onChange={(e) => setTo(e.target.value)} />
      </div>
      <p className={styles.hint}>
        Plata que hay que devolver a los clientes por las devoluciones confirmadas. La caja pide y administración aprueba: nada sale sin ese clic.
        {mpRefunds ? '' : ' Los reintegros por Mercado Pago están apagados: solo se pueden hacer a mano.'}
      </p>
      {!list.loading && !list.error && rows.length === 0 && (
        <EmptyState title="No hay reintegros">Acá aparecen los reintegros de las devoluciones, con los que faltan aprobar o hacer a mano.</EmptyState>
      )}
      {rows.length > 0 && (
        <div className={styles.tableWrap}>
          <table className={`${styles.table} ${styles.clickable}`}>
            <thead>
              <tr><th>Devolución</th><th>Local</th><th>Cliente</th><th>Compra</th><th>Medio</th><th className={styles.right}>Monto</th><th>Estado</th></tr>
            </thead>
            <tbody>
              {rows.flatMap((r) => {
                const id = `${r.orderId}|${r.key}`;
                const actionable = ['por_aprobar', 'a_mano'].includes(r.status);
                const open = actionable && openId === id;
                const toggle = () => { if (actionable) setOpenId(open ? null : id); };
                const st = STATUS[r.status] ?? { label: r.status, tone: 'neutral' };
                return [
                  <tr key={id} tabIndex={actionable ? 0 : undefined} aria-expanded={actionable ? open : undefined} onClick={toggle} onKeyDown={(e) => { if (e.key === 'Enter') toggle(); }}>
                    <td><strong>{r.number}</strong><div className={styles.muted}>{r.date ? formatDateTime(r.date) : '—'}</div></td>
                    <td>{localName(r.localId)}</td>
                    <td className={styles.wrapCell}>{r.customer?.name || '—'}<div className={`${styles.muted} num`}>{r.customer?.docNumber}</div></td>
                    <td className="num">{r.purchaseNumber ?? '—'}</td>
                    <td>{r.methodLabel}{r.paymentId ? <div className={`${styles.muted} num`}>op. {r.paymentId}</div> : null}</td>
                    <td className={`${styles.right} num`}>{formatMoney(r.amount)}</td>
                    <td>
                      <Chip tone={st.tone}>{st.label}</Chip>
                      {r.reason ? <div className={styles.muted}>{r.reason}</div> : null}
                      {r.error ? <div className={styles.muted}>{r.error}</div> : null}
                      {r.approvedBy ? <div className={styles.muted}>Aprobó {r.approvedBy}</div> : null}
                      {r.doneBy ? <div className={styles.muted}>Hizo {r.doneBy}{r.doneNote ? `: ${r.doneNote}` : ''}</div> : null}
                      {r.odooPaymentId ? <div className={`${styles.muted} num`}>Pago Odoo {r.odooPaymentId}</div> : null}
                      {r.odooWarning ? <div className={styles.muted}>Odoo: {r.odooWarning}</div> : null}
                      {r.reconcileByHand ? <div><Chip tone="sent">Conciliar a mano</Chip></div> : null}
                    </td>
                  </tr>,
                  open && (
                    <tr key={`${id}-detail`}>
                      <td colSpan={7}><RefundActions row={r} mpRefunds={mpRefunds} onDone={(msg) => { setOpenId(null); onDone(msg); }} /></td>
                    </tr>
                  ),
                ];
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export const refundsPath = ({ filter, from, to, localId }) => {
  const qs = [];
  const status = FILTERS.find((f) => f.value === filter)?.status;
  if (status) qs.push(`status=${status}`);
  if (localId) qs.push(`localId=${encodeURIComponent(localId)}`);
  if (from) qs.push(`from=${from}`);
  if (to) qs.push(`to=${to}`);
  return `/admin/refunds${qs.length ? `?${qs.join('&')}` : ''}`;
};
