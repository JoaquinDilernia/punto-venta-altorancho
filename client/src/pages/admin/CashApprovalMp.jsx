import { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';
import { formatMoney } from '../../lib/labels.js';
import { formatDateTime } from '../../lib/format.js';
import { Chip, Notice } from '../../components/ui.jsx';
import styles from './admin.module.css';

// OK de Mercado Pago de una caja (decisión 18/12/2026): se aprueba aparte del
// efectivo. No escribe en Odoo al aprobar: la tarea de Mercado Pago concilia
// después los cobros de las ventas de la caja, a medida que están en el extracto.

// Igual que el backend: OK de MP, o caja aprobada antes de separar efectivo y MP.
export const isMpApproved = (session) => session?.mpApproval?.status === 'aprobada'
  || (session?.approval?.status === 'aprobada' && session.approval.scope !== 'efectivo');

const GROUPS = {
  listo: { label: 'Lista para conciliar', tone: 'sent' },
  esperando: { label: 'Esperando extracto', tone: 'neutral' },
  revisar: { label: 'Revisar', tone: 'removed' },
  pendiente: { label: 'Transferencia pendiente', tone: 'pending' },
  conciliado: { label: 'Conciliado', tone: 'done' },
  resuelto: { label: 'Resuelto', tone: 'neutral' },
};
const SUMMARY_ORDER = ['listo', 'esperando', 'revisar', 'pendiente', 'conciliado', 'resuelto'];

// "transferencia:#2" → "Transferencia 2"; "debito:visa" → "Débito".
function paymentLabel(key, methodName) {
  const [methodId, detail = ''] = key.split(':');
  const n = detail.startsWith('#') ? Number(detail.slice(1)) : null;
  return `${methodName?.(methodId) ?? methodId}${n > 1 ? ` ${n}` : ''}`;
}

function detailText(item) {
  if (item.group === 'listo') {
    return item.difference ? `Diferencia ${formatMoney(Math.abs(item.difference))} a redondeo` : 'Mismo monto que el extracto';
  }
  return item.reason ?? '—';
}

export default function CashApprovalMp({ session, methodName, onDone }) {
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const approved = isMpApproved(session);

  useEffect(() => {
    if (session.status !== 'cerrada') return undefined;
    let alive = true;
    setPreview(null);
    api(`/cash/sessions/${session.id}/mp-preview`)
      .then((p) => { if (alive) { setPreview(p); setError(''); } })
      .catch((err) => { if (alive) setError(err.message); });
    return () => { alive = false; };
  }, [session.id, session.status, approved]);

  if (session.status !== 'cerrada') return null;

  async function approve() {
    setBusy(true);
    setError('');
    try {
      await api(`/cash/sessions/${session.id}/approve-mp`, { method: 'POST' });
      onDone?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const items = preview?.items ?? [];
  const counts = preview?.counts ?? {};
  const mpApproval = session.mpApproval;

  return (
    <div className={styles.approval}>
      <h3 className={styles.cardTitle}>
        Mercado Pago {approved && <Chip tone="done">Aprobado</Chip>}
      </h3>
      {approved ? (
        <p className={styles.muted}>
          {mpApproval?.status === 'aprobada'
            ? `Aprobó ${mpApproval.approvedBy} el ${formatDateTime(mpApproval.approvedAt)}.`
            : 'Aprobado junto con la caja.'}
          {' '}El POS concilia cada cobro unos 15 minutos después de que está en el extracto.
        </p>
      ) : (
        <p className={styles.muted}>
          Al aprobar no se escribe nada en Odoo en el momento: el POS concilia lo que está listo en los próximos 15 minutos, y lo que espera el extracto apenas lo importen. Lo que hay que revisar no se toca.
        </p>
      )}
      <Notice kind="error">{error}</Notice>

      {!preview && !error && <p className={styles.muted}>Buscando los cobros en Odoo…</p>}
      {preview && items.length === 0 && <p className={styles.muted}>Esta caja no tuvo cobros por Mercado Pago.</p>}
      {items.length > 0 && (
        <>
          <p>
            {SUMMARY_ORDER.filter((g) => counts[g]).map((g, i) => (
              <span key={g}>{i > 0 ? ' · ' : ''}{GROUPS[g].label}: <strong>{counts[g]}</strong></span>
            ))}
          </p>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr><th>Venta</th><th>Cobro</th><th>Operación MP</th><th className={styles.right}>Monto</th><th>Estado</th><th>Detalle</th></tr>
              </thead>
              <tbody>
                {items.map((it) => (
                  <tr key={`${it.orderId}:${it.key}`}>
                    <td><strong>{it.orderNumber}</strong></td>
                    <td>{paymentLabel(it.key, methodName)}</td>
                    <td className="num">{it.mpPaymentId ?? '—'}</td>
                    <td className={`${styles.right} num`}>{formatMoney(it.amount)}</td>
                    <td><Chip tone={GROUPS[it.group]?.tone ?? 'neutral'}>{GROUPS[it.group]?.label ?? it.group}</Chip></td>
                    <td className={styles.wrapCell}>{detailText(it)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {!approved && (
        <div className={styles.toolbar}>
          <button type="button" className="btn btn-primary" disabled={busy || !preview} onClick={approve}>
            {busy ? 'Aprobando…' : 'Aprobar Mercado Pago'}
          </button>
        </div>
      )}
    </div>
  );
}
