// Botones y confirmaciones de un cambio web, según el estado.
import { useRef, useState } from 'react';
import { formatMoney } from '../../lib/labels.js';
import { FILE_ACCEPT, estimateMoney, isLocal, lineText } from '../../lib/webReturns.js';
import { Notice } from '../../components/ui.jsx';
import { Drawer } from './adminParts.jsx';
import { destinationName } from './webReturnSections.jsx';
import styles from './admin.module.css';
import local from './webReturns.module.css';

// Botón que abre el selector de archivos y entrega el elegido.
export function FileButton({ label, disabled, onFile }) {
  const input = useRef(null);
  return (
    <>
      <input
        ref={input} type="file" accept={FILE_ACCEPT} hidden
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f); }}
      />
      <button type="button" className="btn btn-secondary btn-sm" disabled={disabled} onClick={() => input.current?.click()}>
        {disabled ? 'Procesando…' : label}
      </button>
    </>
  );
}

// Botones de la solicitud. `open(kind)` abre la confirmación correspondiente.
export function ActionBar({ r, locked, onEdit, open, onLabel }) {
  const text = (label) => (locked ? 'Procesando…' : label);
  const btn = (kind, label, cls = 'btn-secondary') => (
    <button key={kind} type="button" className={`btn ${cls}`} disabled={locked} onClick={() => open(kind)}>{text(label)}</button>
  );
  const buttons = [];
  if (r.status === 'pendiente_aprobacion') {
    if (onEdit) buttons.push(<button key="edit" type="button" className="btn btn-secondary" disabled={locked} onClick={() => onEdit(r)}>{text('Editar')}</button>);
    buttons.push(btn('derive', 'Derivar a local'), btn('reject', 'Rechazar'), btn('approve', isLocal(r) ? 'Pasar a gestión' : 'Aprobar', 'btn-primary'));
  }
  if (r.status === 'aprobada') {
    buttons.push(<FileButton key="label" label={r.logistics?.labelPath ? 'Cambiar etiqueta' : 'Subir etiqueta'} disabled={locked} onFile={onLabel} />);
    buttons.push(btn('receive', 'Marcar recibida', 'btn-primary'));
  }
  if (r.status === 'reintegro_pendiente') buttons.push(btn('refund', 'Marcar reintegro hecho', 'btn-primary'));
  if (r.status === 'recibida' || r.status === 'reintegrada') buttons.push(btn('close', 'Cerrar', 'btn-primary'));
  if (!buttons.length) return null;
  return <div className={styles.rowActions}>{buttons}</div>;
}

// CAMBIO LOCAL: al aprobar no se toca Odoo, solo cambia de estado.
function LocalApproveSummary({ r }) {
  return (
    <div className={local.summary}>
      <p>La solicitud <strong>{r.number}</strong> (CAMBIO LOCAL) pasa a gestión.</p>
      <Notice kind="info">No crea nada en Odoo: el cambio, el stock y la logística se coordinan a mano.</Notice>
      <ul>{(r.returnLines ?? []).map((l, i) => <li key={i}>Vuelve: {lineText(l)}</li>)}</ul>
      {r.kind === 'cambio' && (r.requestedNewLines ?? []).length > 0 && (
        <ul>{r.requestedNewLines.map((l, i) => <li key={i}>Pide: {lineText(l)}</li>)}</ul>
      )}
    </div>
  );
}

// Lo que se va a crear en Odoo al aprobar.
function ApproveSummary({ r }) {
  if (isLocal(r)) return <LocalApproveSummary r={r} />;
  const m = estimateMoney(r);
  const byDest = new Map();
  for (const l of r.returnLines ?? []) {
    const key = l.destinationId ?? '';
    if (!byDest.has(key)) byDest.set(key, []);
    byDest.get(key).push(l);
  }
  const evidence = (r.evidence ?? []).length;
  const ship = Number(r.logistics?.shippingCharge) || 0;
  return (
    <div className={local.summary}>
      <p>Se va a aprobar {r.kind === 'cambio' ? 'el cambio' : 'la devolución'} <strong>{r.number}</strong>. En Odoo se crea:</p>
      {r.kind === 'cambio' && (
        <div>
          <h3 className={local.subTitle}>Pedido de cambio confirmado (E Commerce · Tienda Nube · Cambio)</h3>
          <ul>
            {(r.newLines ?? []).map((l, i) => <li key={i}>{l.qty} × {l.sku} {l.name}</li>)}
            {ship > 0 && <li>Envío: {formatMoney(ship)}</li>}
          </ul>
          <p>Diferencia a cobrar: <strong>{formatMoney(m.differenceToCollect)}</strong></p>
        </div>
      )}
      {[...byDest.entries()].map(([dest, lines]) => (
        <div key={dest}>
          <h3 className={local.subTitle}>Devolución de stock a {destinationName(r, dest)} (queda sin validar hasta recibir)</h3>
          <ul>{lines.map((l, i) => <li key={i}>{l.qty} × {l.sku} {l.name}</li>)}</ul>
        </div>
      ))}
      {evidence > 0 && <p>Se adjunta{evidence === 1 ? '' : 'n'} {evidence} archivo{evidence === 1 ? '' : 's'} de evidencia.</p>}
      {m.refundPending > 0 && <p>Queda un reintegro pendiente de {formatMoney(m.refundPending)} para facturación (el sistema no devuelve plata).</p>}
      {r.reason === 'falla' && evidence === 0 && <Notice kind="error">En una falla hacen falta fotos o video antes de aprobar.</Notice>}
      {r.kind === 'cambio' && (r.newLines ?? []).length === 0 && (
        <Notice kind="error">
          Falta elegir el producto nuevo con Editar
          {(r.requestedNewLines ?? []).length ? ` (el cliente pidió: ${r.requestedNewLines.map(lineText).join(', ')})` : ''}.
        </Notice>
      )}
    </div>
  );
}

const TITLES = {
  approve: 'Aprobar solicitud', reject: 'Rechazar solicitud', derive: 'Derivar a local',
  receive: 'Marcar recibida', refund: 'Marcar reintegro hecho', close: 'Cerrar solicitud',
};
const SUBMIT = {
  approve: 'Aprobar', reject: 'Rechazar', derive: 'Derivar', receive: 'Marcar recibida', refund: 'Marcar hecho', close: 'Cerrar',
};

// Confirmación de una acción. `onSubmit(body)` manda la acción al servidor.
export function ActionDialog({ kind, r, saving, error, onCancel, onSubmit }) {
  const [reason, setReason] = useState('');
  const [localId, setLocalId] = useState('');
  const [note, setNote] = useState('');
  const [missing, setMissing] = useState('');

  const submit = () => {
    if (kind === 'reject' && !reason.trim()) return setMissing('Escribí el motivo del rechazo');
    if (kind === 'derive' && !localId) return setMissing('Elegí el local');
    setMissing('');
    if (kind === 'reject') return onSubmit({ reason: reason.trim() });
    if (kind === 'derive') return onSubmit({ localId });
    if (kind === 'refund') return onSubmit({ note: note.trim() || null });
    return onSubmit({});
  };

  const toManage = kind === 'approve' && isLocal(r);
  const title = toManage ? 'Pasar a gestión' : (kind === 'approve' && r.odoo?.error ? 'Reintentar aprobación' : TITLES[kind]);
  return (
    <Drawer title={title} onClose={onCancel} onSubmit={submit} saving={saving} submitLabel={toManage ? 'Pasar a gestión' : SUBMIT[kind]}>
      <Notice kind="error">{missing || error}</Notice>
      {kind === 'approve' && <ApproveSummary r={r} />}
      {kind === 'reject' && (
        <label className="field">
          <span className="field-label">Motivo del rechazo *</span>
          <textarea className="input" rows={4} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
        </label>
      )}
      {kind === 'derive' && (
        <label className="field">
          <span className="field-label">Local *</span>
          <select className="select" value={localId} onChange={(e) => setLocalId(e.target.value)}>
            <option value="">Elegir…</option>
            {(r.locales ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
      )}
      {kind === 'receive' && (
        <p>
          Se validan en Odoo las devoluciones de stock de {r.number}
          {r.returnLines?.length ? ` (${[...new Set(r.returnLines.map((l) => destinationName(r, l.destinationId)))].join(', ')})` : ''}.
          {Number(r.money?.refundPending) > 0 ? ' Después queda el reintegro pendiente para facturación.' : ''}
        </p>
      )}
      {kind === 'refund' && (
        <>
          <p>Facturación ya hizo el reintegro de {formatMoney(r.money?.refundPending)}. El sistema solo lo deja registrado.</p>
          <label className="field">
            <span className="field-label">Nota (opcional)</span>
            <textarea className="input" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ej.: transferencia del 20/11" />
          </label>
        </>
      )}
      {kind === 'close' && <p>La solicitud {r.number} queda cerrada y ya no se puede modificar.</p>}
    </Drawer>
  );
}
