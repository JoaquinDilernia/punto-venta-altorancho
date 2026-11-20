import { useEffect, useRef, useState } from 'react';
import { formatDateTime } from '../../lib/format.js';
import { KIND_LABELS, REASON_LABELS, STATUS_LABELS, STATUS_TONES } from '../../lib/webReturns.js';
import { Chip, EmptyState, Notice } from '../../components/ui.jsx';
import { useApiData } from './adminParts.jsx';
import styles from './admin.module.css';
import local from './webReturns.module.css';

const TABS = [
  { value: 'pendiente', label: 'Pendiente', status: 'pendiente_aprobacion' },
  { value: 'curso', label: 'En curso', status: 'aprobada,recibida,reintegro_pendiente' },
  { value: 'todas', label: 'Todas', status: '' },
];

export default function WebReturnsView({ onOpen, onNew, refreshKey = 0 }) {
  const [tab, setTab] = useState('pendiente');
  const [text, setText] = useState('');
  const [q, setQ] = useState('');

  const status = TABS.find((t) => t.value === tab).status;
  const params = new URLSearchParams();
  if (status) params.set('status', status);
  if (q) params.set('q', q);
  const qs = params.toString();
  const list = useApiData(`/admin/web-returns${qs ? `?${qs}` : ''}`);
  // Al volver del detalle se recarga (puede haber cambiado de estado).
  const { reload } = list;
  const lastKey = useRef(refreshKey);
  useEffect(() => {
    if (refreshKey === lastKey.current) return;
    lastKey.current = refreshKey;
    reload();
  }, [refreshKey, reload]);
  const rows = Array.isArray(list.data) ? list.data : (list.data?.returns ?? []);

  const search = (e) => { e.preventDefault(); setQ(text.trim()); };

  return (
    <div className={styles.view}>
      <header className={styles.viewHead}>
        <h1 className={styles.viewTitle}>Cambios web</h1>
        <button type="button" className="btn btn-primary" onClick={() => onNew?.()}>Nueva solicitud</button>
      </header>

      <div className={local.tabs} role="tablist" aria-label="Estado">
        {TABS.map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={tab === t.value}
            className={`${styles.filter} ${tab === t.value ? styles.filterOn : ''}`}
            onClick={() => setTab(t.value)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <form className={styles.toolbar} onSubmit={search}>
        <input className={`input ${styles.searchInput}`} type="search" placeholder="CW, pedido TN, nombre o teléfono" aria-label="Buscar solicitudes" value={text} onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="btn btn-primary">Buscar</button>
        {q && <button type="button" className="btn btn-ghost" onClick={() => { setText(''); setQ(''); }}>Limpiar</button>}
      </form>

      <Notice kind="error">{list.error}</Notice>
      {list.loading && <p className={styles.muted}>Cargando…</p>}
      {!list.loading && !list.error && rows.length === 0 && (
        <EmptyState title="No hay solicitudes">
          {q ? 'Probá con otra búsqueda.' : 'Acá aparecen los cambios y devoluciones que llegan por la web.'}
        </EmptyState>
      )}

      {rows.length > 0 && (
        <div className={styles.tableWrap}>
          <table className={`${styles.table} ${styles.clickable}`}>
            <thead>
              <tr><th>N°</th><th>Fecha</th><th>Cliente</th><th>Pedido TN</th><th>Tipo</th><th>Motivo</th><th>Estado</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} tabIndex={0} onClick={() => onOpen?.(r.id)} onKeyDown={(e) => { if (e.key === 'Enter') onOpen?.(r.id); }}>
                  <td className={`${local.number} num`}>{r.number}</td>
                  <td className="num">{formatDateTime(r.createdAt)}</td>
                  <td className={styles.wrapCell}>{r.customer?.name || '—'}</td>
                  <td className="num">{r.purchase?.ref || '—'}</td>
                  <td>{KIND_LABELS[r.kind] ?? r.kind}</td>
                  <td>{REASON_LABELS[r.reason] ?? r.reason}{r.late ? <span className={local.late}><Chip tone="removed">Fuera de plazo</Chip></span> : null}</td>
                  <td>
                    <Chip tone={STATUS_TONES[r.status] ?? 'neutral'}>{STATUS_LABELS[r.status] ?? r.status}</Chip>
                    {r.busy ? <span className={local.busy}> · procesando</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
