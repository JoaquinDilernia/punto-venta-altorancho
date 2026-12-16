// Detalle de un cambio o devolución web, con sus acciones según el estado.
import { useEffect, useRef, useState } from 'react';
import {
  PRIORITY_LABELS, PRIORITY_TONES, REASON_LABELS, displayStatus, isBusy, isLocal, priorityOf, typeLabel,
  uploadWebReturnFile, webReturnAction,
} from '../../lib/webReturns.js';
import { Chip, Notice } from '../../components/ui.jsx';
import { useApiData } from './adminParts.jsx';
import { ActionBar, ActionDialog, FileButton } from './WebReturnActions.jsx';
import { ManageCard, NotesCard } from './webReturnManage.jsx';
import { CustomerCard, EvidenceCard, HistoryCard, LinesCard, LogisticsCard, MoneyCard, OdooCard } from './webReturnSections.jsx';
import styles from './admin.module.css';
import local from './webReturns.module.css';

const ENDPOINTS = { approve: 'approve', reject: 'reject', derive: 'derive', receive: 'receive', refund: 'refund-done', close: 'close' };

// `reloadKey`: al cambiar, se vuelve a leer (después de editar). `notice`: aviso
// que deja el formulario (p. ej. archivos que no se subieron).
export default function WebReturnDetail({ id, reloadKey = 0, notice, onNotice, onBack, onEdit, onChanged }) {
  const detail = useApiData(`/admin/web-returns/${encodeURIComponent(id)}`);
  const { reload } = detail;
  // Si una recarga falla, se siguen mostrando los últimos datos con el error arriba
  // (useApiData deja data en null; acá se guarda la última respuesta buena).
  const [last, setLast] = useState(null);
  useEffect(() => { if (detail.data) setLast(detail.data); }, [detail.data]);
  const r = detail.data ?? last;
  const lastKey = useRef(reloadKey);
  useEffect(() => {
    if (reloadKey === lastKey.current) return;
    lastKey.current = reloadKey;
    reload();
  }, [reloadKey, reload]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState(null);
  const busy = isBusy(r);
  const locked = running || busy;

  // Mientras otra persona (o el bot) la procesa, se vuelve a consultar cada 5 s.
  useEffect(() => {
    if (!busy) return undefined;
    const timer = setInterval(reload, 5000);
    return () => clearInterval(timer);
  }, [busy, reload]);

  const run = async (work, { closeDialog = true } = {}) => {
    setRunning(true);
    setError('');
    try {
      await work();
      if (closeDialog) setDialog(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setRunning(false);
      reload();
      onChanged?.();
    }
  };

  const act = (body) => run(() => webReturnAction(id, ENDPOINTS[dialog], body));
  const upload = (target) => (file) => run(() => uploadWebReturnFile(id, target, file));
  const open = (kind) => { setError(''); setDialog(kind); };

  if (!r) {
    return (
      <div className={styles.view}>
        <div><button type="button" className="btn btn-ghost btn-sm" onClick={onBack}>← Volver</button></div>
        <Notice kind="error">{detail.error}</Notice>
        {detail.loading && <p className={styles.muted}>Cargando…</p>}
      </div>
    );
  }

  const editable = r.status === 'pendiente_aprobacion';
  const loc = isLocal(r);
  const st = displayStatus(r);
  const prio = priorityOf(r);
  const refresh = () => { reload(); onChanged?.(); };
  return (
    <div className={styles.view}>
      <div><button type="button" className="btn btn-ghost btn-sm" onClick={onBack}>← Volver a la lista</button></div>
      <header className={styles.viewHead}>
        <div className={local.titleRow}>
          <h1 className={styles.viewTitle}>{r.number}</h1>
          {loc && <span className={local.localBadge}>CAMBIO LOCAL</span>}
          <Chip tone={st.tone}>{st.label}</Chip>
          {prio !== 'normal' && <Chip tone={PRIORITY_TONES[prio]}>{PRIORITY_LABELS[prio]}</Chip>}
          <span className={styles.muted}>{typeLabel(r)} · {REASON_LABELS[r.reason] ?? r.reason}</span>
          {r.purchase?.late && <Chip tone="removed">Fuera de plazo</Chip>}
          {busy && <span className={local.busy}>Procesando{r.busy?.by ? ` (${r.busy.by})` : ''}…</span>}
        </div>
        <ActionBar r={r} locked={locked} onEdit={loc ? null : onEdit}open={open} onLabel={upload('label')} />
      </header>

      <Notice kind="error" onClose={notice ? () => onNotice?.('') : undefined}>{notice}</Notice>
      {detail.error && <Notice kind="error">No se pudo actualizar ({detail.error}). Se muestran los últimos datos cargados.</Notice>}
      {!dialog && <Notice kind="error" onClose={error ? () => setError('') : undefined}>{error}</Notice>}

      <div className={local.detailGrid}>
        <ManageCard r={r} disabled={locked} onSaved={refresh} />
        <NotesCard r={r} disabled={locked} onSaved={refresh} />
        <CustomerCard r={r} />
        {loc ? <LogisticsCard r={r} /> : <MoneyCard r={r} />}
        <div className={styles.span2}><LinesCard r={r} /></div>
        <div className={styles.span2}>
          <EvidenceCard r={r} upload={editable ? <FileButton label="Agregar evidencia" disabled={locked} onFile={upload('evidence')} /> : null} />
        </div>
        {!loc && <LogisticsCard r={r} />}
        {!loc && (
          <OdooCard
            r={r}
            retry={editable ? (
              <button type="button" className="btn btn-secondary btn-sm" disabled={locked} onClick={() => open('approve')}>
                {locked ? 'Procesando…' : 'Reintentar aprobación'}
              </button>
            ) : null}
          />
        )}
        <div className={styles.span2}><HistoryCard r={r} /></div>
      </div>

      {dialog && (
        <ActionDialog
          kind={dialog} r={r} saving={locked} error={error}
          onCancel={() => { if (!running) setDialog(null); }}
          onSubmit={act}
        />
      )}
    </div>
  );
}
