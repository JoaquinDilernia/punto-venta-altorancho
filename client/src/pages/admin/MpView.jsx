import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api.js';
import { formatMoney } from '../../lib/labels.js';
import { formatDateTime, formatTime } from '../../lib/format.js';
import { Chip, EmptyState, Notice } from '../../components/ui.jsx';
import { useApiData } from './adminParts.jsx';
import RefundsTab, { refundsPath } from './RefundsTab.jsx';
import styles from './admin.module.css';

// Cobros de Mercado Pago que el cruce automático no cerró, y pagos del posnet
// sin venta del POS. Lo verificado se concilia solo: acá queda lo dudoso.
const TABS = [
  { value: 'dia', label: 'Del día' },
  { value: 'dudoso', label: 'Dudosos' },
  { value: 'no_encontrado', label: 'No encontrados' },
  { value: 'devuelto', label: 'Devueltos' },
  { value: 'pendiente', label: 'Pendientes' },
  { value: 'sobrantes', label: 'Sobrantes del posnet' },
  { value: 'reintegros', label: 'Reintegros' },
];
const STATUS = {
  verificado: { label: 'Verificado', tone: 'done' },
  conciliado: { label: 'Conciliado en Odoo', tone: 'done' },
  resuelto: { label: 'Resuelto', tone: 'neutral' },
  dudoso: { label: 'Dudoso', tone: 'sent' },
  no_encontrado: { label: 'No encontrado', tone: 'removed' },
  devuelto: { label: 'Devuelto en Mercado Pago', tone: 'removed' },
  pendiente: { label: 'Pendiente', tone: 'pending' },
};
// Estados en los que administración puede asignar un pago o marcarlo resuelto.
const ISSUE_STATUSES = ['dudoso', 'no_encontrado', 'devuelto', 'pendiente'];
const EMPTY = {
  dia: ['No hay cobros de Mercado Pago ese día', 'Acá aparecen todos los cobros con posnet o transferencia de las ventas confirmadas ese día, con su número de operación.'],
  dudoso: ['No hay cobros dudosos', 'Cuando un cobro tenga más de un pago posible en Mercado Pago, aparece acá para elegirlo.'],
  no_encontrado: ['No hay cobros sin encontrar', 'Acá aparecen las transferencias que vencieron sin acreditarse y los cobros del posnet sin movimiento.'],
  devuelto: ['No hay cobros devueltos', 'Acá aparecen los pagos que figuran devueltos o cancelados en Mercado Pago.'],
  pendiente: ['No hay cobros pendientes', 'Las transferencias sin acreditar se siguen buscando solas cada 15 minutos.'],
};

// Hoy en Argentina como AAAA-MM-DD.
const todayArt = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());

// Carga una lista con `path`; sólo vale la última respuesta. Sin path, vacía.
// Las filas son del path con que se cargaron: al cambiar de pestaña o de local
// no se muestran las de antes (ni se suman como sobrantes) mientras carga.
function useList(path) {
  const [state, setState] = useState({ path: null, items: [], error: '', loading: false });
  const seq = useRef(0);
  const load = useCallback(async () => {
    const id = ++seq.current;
    if (!path) { setState({ path: null, items: [], error: '', loading: false }); return; }
    setState((s) => (s.path === path ? { ...s, loading: true, error: '' } : { path, items: [], error: '', loading: true }));
    try {
      const items = await api(path);
      if (id === seq.current) setState({ path, items: Array.isArray(items) ? items : [], error: '', loading: false });
    } catch (err) {
      if (id === seq.current) setState({ path, items: [], error: err.message, loading: false });
    }
  }, [path]);
  useEffect(() => { load(); }, [load]);
  const current = state.path === path;
  return { items: current ? state.items : [], error: current ? state.error : '', loading: current ? state.loading : Boolean(path), reload: load };
}

function Actions({ issue, onDone }) {
  const [paymentId, setPaymentId] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const base = `/admin/mp/${encodeURIComponent(issue.orderId)}`;

  async function run(kind, path, body, message) {
    setBusy(kind);
    setError('');
    try {
      await api(path, { method: 'POST', body });
      onDone(message);
    } catch (err) {
      setError(err.message);
      setBusy('');
    }
  }
  const assign = (id, kind = `assign-${id}`) => run(kind, `${base}/assign`, { key: issue.key, paymentId: id }, `Pago ${id} asignado a ${issue.number}: queda verificado y se concilia solo.`);
  const submitManual = (e) => {
    e.preventDefault();
    const id = paymentId.replace(/\D/g, '');
    if (!id) { setError('Escribí el número de operación de Mercado Pago'); return; }
    assign(id, 'manual');
  };
  const submitResolve = (e) => {
    e.preventDefault();
    if (!reason.trim()) { setError('Escribí el motivo'); return; }
    run('resolve', `${base}/resolve`, { key: issue.key, reason: reason.trim() }, `Cobro de ${issue.number} marcado como resuelto.`);
  };
  const candidates = issue.candidates ?? [];

  return (
    <div className={styles.creditDetail}>
      {issue.mp?.status === 'dudoso' && (
        <>
          <strong>Pagos posibles en Mercado Pago</strong>
          {candidates.length === 0 && <p className={styles.muted}>Los pagos posibles ya quedaron asignados a otras ventas. Cargá el número de operación a mano o marcalo como resuelto.</p>}
          {candidates.length > 0 && (
            <ul className={styles.creditMoves}>
              {candidates.map((c) => (
                <li key={c.id}>
                  <span>
                    <strong className="num">{c.amount != null ? formatMoney(c.amount) : '—'}</strong>
                    <span className={styles.muted}> · {c.createdAt ? formatDateTime(c.createdAt) : 'sin datos'} · pagador {c.payerDoc || 'sin documento'} · op. {c.id}</span>
                  </span>
                  <button type="button" className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => assign(c.id)}>
                    {busy === `assign-${c.id}` ? 'Asignando…' : 'Asignar'}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <div className={styles.grid2}>
        <form className={styles.destBox} onSubmit={submitManual}>
          <strong>Asignar un pago a mano</strong>
          <label className="field">
            <span className="field-label">Número de operación de Mercado Pago</span>
            <input className="input" inputMode="numeric" value={paymentId} onChange={(e) => setPaymentId(e.target.value)} />
          </label>
          <div><button type="submit" className="btn btn-secondary" disabled={!!busy}>{busy === 'manual' ? 'Asignando…' : 'Asignar'}</button></div>
        </form>
        <form className={styles.destBox} onSubmit={submitResolve}>
          <strong>Marcar resuelto</strong>
          <label className="field">
            <span className="field-label">Motivo *</span>
            <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ej.: pagó en efectivo" />
          </label>
          <div><button type="submit" className="btn btn-secondary" disabled={!!busy}>{busy === 'resolve' ? 'Guardando…' : 'Marcar resuelto'}</button></div>
        </form>
      </div>
      <p className={styles.hint}>Marcar resuelto no concilia nada en Odoo: el cobro sale de esta lista.</p>
      <Notice kind="error">{error}</Notice>
    </div>
  );
}

function IssuesTable({ issues, localName, onDone, showOdoo = false }) {
  const [openId, setOpenId] = useState(null);
  return (
    <div className={styles.tableWrap}>
      <table className={`${styles.table} ${styles.clickable}`}>
        <thead>
          <tr><th>Venta</th><th>Local</th><th>Cliente</th><th>Teléfono</th><th>Cobro</th><th className={styles.right}>Monto</th><th>Estado</th>{showOdoo && <th>Recibo Odoo</th>}</tr>
        </thead>
        <tbody>
          {issues.flatMap((i) => {
            const id = `${i.orderId}|${i.key}`;
            const actionable = ISSUE_STATUSES.includes(i.mp?.status) && i.orderStatus !== 'anulado';
            const open = actionable && openId === id;
            const toggle = () => { if (actionable) setOpenId(open ? null : id); };
            const st = STATUS[i.mp?.status] ?? { label: i.mp?.status, tone: 'neutral' };
            return [
              <tr key={id} tabIndex={actionable ? 0 : undefined} aria-expanded={actionable ? open : undefined} onClick={toggle} onKeyDown={(e) => { if (e.key === 'Enter') toggle(); }}>
                <td><strong>{i.number}</strong><div className={styles.muted}>{formatDateTime(i.date)}</div></td>
                <td>{localName(i.localId)}</td>
                <td className={styles.wrapCell}>{i.customer?.name || '—'}<div className={`${styles.muted} num`}>{i.customer?.docNumber}</div></td>
                <td className="num">{i.customer?.phone ? <a href={`tel:${i.customer.phone}`} onClick={(e) => e.stopPropagation()}>{i.customer.phone}</a> : '—'}</td>
                <td>{i.label}{i.mp?.deadline ? <div className={styles.muted}>Plazo: {formatDateTime(i.mp.deadline)}</div> : null}</td>
                <td className={`${styles.right} num`}>{formatMoney(i.amount)}</td>
                <td><Chip tone={st.tone}>{st.label}</Chip>{i.mp?.paymentId ? <div className={`${styles.muted} num`}>op. {i.mp.paymentId}</div> : null}{i.orderStatus === 'anulado' ? <div className={styles.muted}>Venta anulada</div> : null}</td>
                {showOdoo && <td className="num">{i.odooPaymentId ?? '—'}</td>}
              </tr>,
              open && (
                <tr key={`${id}-detail`}>
                  <td colSpan={showOdoo ? 8 : 7}><Actions issue={i} onDone={(msg) => { setOpenId(null); onDone(msg); }} /></td>
                </tr>
              ),
            ];
          })}
        </tbody>
      </table>
    </div>
  );
}

function SurplusTable({ payments }) {
  const total = payments.reduce((s, p) => s + (p.amount ?? 0), 0);
  return (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <thead>
          <tr><th>Hora</th><th>N° de operación</th><th>Pagador</th><th className={styles.right}>Monto</th></tr>
        </thead>
        <tbody>
          {payments.map((p) => (
            <tr key={p.id}>
              <td className="num">{formatTime(p.createdAt)}</td>
              <td className="num">{p.id}</td>
              <td className="num">{p.payerDoc || '—'}</td>
              <td className={`${styles.right} num`}>{formatMoney(p.amount)}</td>
            </tr>
          ))}
          <tr>
            <td colSpan={3}><strong>Total sin venta en el POS</strong></td>
            <td className={`${styles.right} num`}><strong>{formatMoney(total)}</strong></td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

export default function MpView() {
  const locales = useApiData('/admin/locales');
  const [localId, setLocalId] = useState('');
  const [tab, setTab] = useState('dia');
  const [date, setDate] = useState(todayArt);
  const [saved, setSaved] = useState('');
  const config = useApiData('/config');
  const [refundFilter, setRefundFilter] = useState('default');
  const [refundFrom, setRefundFrom] = useState('');
  const [refundTo, setRefundTo] = useState('');
  const refunds = tab === 'reintegros';
  const surplus = tab === 'sobrantes';
  const day = tab === 'dia';
  const localQs = localId ? `&localId=${encodeURIComponent(localId)}` : '';

  const issuesPath = surplus || refunds ? null
    : day ? (date ? `/admin/mp/day?date=${date}${localQs}` : null)
    : `/admin/mp?status=${tab}${localQs}`;
  const surplusPath = surplus && localId && date ? `/admin/mp/surplus?localId=${encodeURIComponent(localId)}&date=${date}` : null;
  const refundsUrl = refunds ? refundsPath({ filter: refundFilter, from: refundFrom, to: refundTo, localId }) : null;
  const list = useList(refundsUrl ?? issuesPath ?? surplusPath);

  const activeLocales = (locales.data ?? []).filter((l) => l.active !== false);
  const localName = (id) => locales.data?.find((l) => l.id === id)?.name ?? id ?? '—';
  const [emptyTitle, emptyText] = EMPTY[tab] ?? [];

  return (
    <div className={styles.view}>
      <header className={styles.viewHead}>
        <h1 className={styles.viewTitle}>Mercado Pago</h1>
        <div className={styles.toolbar}>
          <select className="select" aria-label="Local" value={localId} onChange={(e) => setLocalId(e.target.value)}>
            <option value="">{surplus ? 'Elegí el local' : 'Todos los locales'}</option>
            {activeLocales.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
          {(surplus || day) && <input className="input" type="date" aria-label="Día" value={date} max={todayArt()} onChange={(e) => setDate(e.target.value)} />}
          <button type="button" className="btn btn-secondary" onClick={list.reload} disabled={list.loading}>Actualizar</button>
        </div>
      </header>

      <div className={styles.filters}>
        {TABS.map((t) => (
          <button key={t.value} type="button" className={`${styles.filter} ${tab === t.value ? styles.filterOn : ''}`} aria-pressed={tab === t.value} onClick={() => { setSaved(''); setTab(t.value); }}>{t.label}</button>
        ))}
      </div>

      {day && <p className={styles.hint}>Todos los cobros de Mercado Pago (posnet y transferencias) de las ventas confirmadas ese día. Los que tienen algo para resolver se abren con un clic.</p>}
      {surplus && <p className={styles.hint}>Pagos aprobados del posnet del local en ese día que no quedaron ligados a ninguna venta del POS. Es informativo.</p>}
      <Notice kind="error">{list.error || locales.error || config.error}</Notice>
      <Notice kind="success" onClose={saved ? () => setSaved('') : undefined}>{saved}</Notice>
      {list.loading && <p className={styles.muted}>Cargando…</p>}

      {!list.loading && !list.error && surplus && !localId && (
        <EmptyState title="Elegí un local">Los sobrantes se ven de a un local y un día.</EmptyState>
      )}
      {!list.loading && !list.error && surplus && localId && list.items.length === 0 && (
        <EmptyState title="No hay sobrantes ese día">Todos los pagos del posnet de ese día tienen su venta en el POS.</EmptyState>
      )}
      {!list.loading && !list.error && !surplus && !refunds && list.items.length === 0 && (
        <EmptyState title={emptyTitle}>{emptyText}</EmptyState>
      )}

      {refunds && (
        <RefundsTab
          list={list} filter={refundFilter} setFilter={setRefundFilter} from={refundFrom} setFrom={setRefundFrom} to={refundTo} setTo={setRefundTo}
          localName={localName} mpRefunds={config.data?.settings?.mpRefunds !== false}
          onDone={(msg) => { setSaved(msg); list.reload(); }}
        />
      )}
      {!surplus && !refunds && list.items.length > 0 && (
        <IssuesTable issues={list.items} localName={localName} showOdoo={day} onDone={(msg) => { setSaved(msg); list.reload(); }} />
      )}
      {surplus && list.items.length > 0 && <SurplusTable payments={list.items} />}
    </div>
  );
}
