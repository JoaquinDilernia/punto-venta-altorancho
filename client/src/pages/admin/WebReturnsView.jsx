// Lista de cambios y devoluciones: tarjetas con los datos que pidió Cami y filtros.
// El servidor filtra y ordena (urgentes primero, más antiguas primero); acá se
// vuelve a aplicar lo mismo por las dudas.
import { useEffect, useMemo, useRef, useState } from 'react';
import { toMs } from '../../lib/format.js';
import {
  DISPLAY_STATUSES, DISPLAY_TO_STATUS, KIND_LABELS, PAYER_LABELS, PRIORITIES, PRIORITY_LABELS, REASON_LABELS,
  ageText, displayStatus, fetchAdminNames, filterReturns, isLocal, priorityOf, productSummary, replacementSummary,
  sortReturns, typeLabel,
} from '../../lib/webReturns.js';
import { Chip, EmptyState, Notice } from '../../components/ui.jsx';
import { useApiData } from './adminParts.jsx';
import styles from './admin.module.css';
import local from './webReturns.module.css';

const OPEN_STATUSES = 'pendiente_aprobacion,aprobada,recibida,reintegro_pendiente';
const EMPTY_FILTERS = { priority: '', kind: '', reason: '', source: '', payer: '', assignee: '', display: 'abiertas', recent: false };

function Select({ label, value, onChange, children }) {
  return (
    <label className={`field ${local.filterField}`}>
      <span className="field-label">{label}</span>
      <select className="select" value={value} onChange={(e) => onChange(e.target.value)}>{children}</select>
    </label>
  );
}

export default function WebReturnsView({ onOpen, onNew, refreshKey = 0 }) {
  const [f, setF] = useState(EMPTY_FILTERS);
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [admins, setAdmins] = useState([]);
  const set = (key) => (value) => setF((cur) => ({ ...cur, [key]: value }));

  // Usuarios admin para el filtro de responsable (si falla, quedan los de la lista).
  useEffect(() => {
    let alive = true;
    fetchAdminNames().then((names) => { if (alive) setAdmins(names); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  const params = new URLSearchParams();
  const status = f.display === 'abiertas' ? OPEN_STATUSES : (f.display === 'todas' ? '' : DISPLAY_TO_STATUS[f.display]);
  if (status) params.set('status', status);
  for (const key of ['priority', 'kind', 'reason', 'source', 'payer']) if (f[key]) params.set(key, f[key]);
  if (f.assignee && f.assignee !== '-') params.set('assignee', f.assignee);
  if (f.recent) params.set('sort', 'recent');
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
  const data = list.data;

  const display = DISPLAY_TO_STATUS[f.display] ? f.display : '';
  const raw = useMemo(() => (Array.isArray(data) ? data : (data?.returns ?? [])), [data]);
  const rows = useMemo(
    () => sortReturns(filterReturns(raw, { ...f, display }), { recent: f.recent, toMs }),
    [raw, f, display],
  );
  const assignees = useMemo(() => [...new Set([
    ...admins,
    ...raw.map((r) => String(r.assignee ?? '').trim()).filter(Boolean),
  ])].sort((a, b) => a.localeCompare(b, 'es')), [admins, raw]);

  const filtered = !!q || Object.keys(EMPTY_FILTERS).some((k) => f[k] !== EMPTY_FILTERS[k]);
  const search = (e) => { e.preventDefault(); setQ(text.trim()); };
  const clear = () => { setF(EMPTY_FILTERS); setText(''); setQ(''); };
  const now = Date.now();

  return (
    <div className={styles.view}>
      <header className={styles.viewHead}>
        <h1 className={styles.viewTitle}>Cambios web</h1>
        <button type="button" className="btn btn-primary" onClick={() => onNew?.()}>Nueva solicitud</button>
      </header>

      <form className={styles.toolbar} onSubmit={search}>
        <input className={`input ${styles.searchInput}`} type="search" placeholder="CW, pedido, cliente o producto" aria-label="Buscar solicitudes" value={text} onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="btn btn-primary">Buscar</button>
        {filtered && <button type="button" className="btn btn-ghost" onClick={clear}>Limpiar filtros</button>}
      </form>

      <div className={local.filterBar}>
        <Select label="Estado" value={f.display} onChange={set('display')}>
          <option value="abiertas">Abiertas</option>
          <option value="todas">Todas</option>
          {DISPLAY_STATUSES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
        </Select>
        <Select label="Prioridad" value={f.priority} onChange={set('priority')}>
          <option value="">Todas</option>
          {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>)}
        </Select>
        <Select label="Antigüedad" value={f.recent ? 'recent' : ''} onChange={(v) => set('recent')(v === 'recent')}>
          <option value="">Más antiguas primero</option>
          <option value="recent">Más recientes primero</option>
        </Select>
        <Select label="Tipo" value={f.kind} onChange={set('kind')}>
          <option value="">Todos</option>
          {Object.entries(KIND_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <Select label="Canal de compra" value={f.source} onChange={set('source')}>
          <option value="">Todos</option>
          <option value="web">Web</option>
          <option value="local">Local (CAMBIO LOCAL)</option>
        </Select>
        <Select label="Motivo" value={f.reason} onChange={set('reason')}>
          <option value="">Todos</option>
          {Object.entries(REASON_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <Select label="Logística a cargo de" value={f.payer} onChange={set('payer')}>
          <option value="">Todos</option>
          {Object.entries(PAYER_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <Select label="Responsable" value={f.assignee} onChange={set('assignee')}>
          <option value="">Todos</option>
          <option value="-">Sin responsable</option>
          {assignees.map((name) => <option key={name} value={name}>{name}</option>)}
        </Select>
      </div>

      <Notice kind="error">{list.error}</Notice>
      {list.loading && <p className={styles.muted}>Cargando…</p>}
      {!list.loading && !list.error && rows.length === 0 && (
        <EmptyState title="No hay solicitudes">
          {filtered ? 'Probá con otros filtros o con otra búsqueda.' : 'Acá aparecen los cambios y devoluciones que llegan por la web y por el bot.'}
        </EmptyState>
      )}

      {rows.length > 0 && (
        <ul className={local.cardList}>
          {rows.map((r) => <ReturnCard key={r.id} r={r} now={now} onOpen={onOpen} />)}
        </ul>
      )}
    </div>
  );
}

function Field({ label, children }) {
  return (
    <div className={local.cardField}>
      <span className={local.cardLabel}>{label}</span>
      <span className={local.cardValue}>{children || '—'}</span>
    </div>
  );
}

function ReturnCard({ r, now, onOpen }) {
  const st = displayStatus(r);
  const prio = priorityOf(r);
  const lg = r.logistics ?? {};
  const isLoc = isLocal(r);
  const order = isLoc
    ? [r.number, r.purchase?.localName ? `Local ${r.purchase.localName}` : 'Compra en local', r.purchase?.ref].filter(Boolean).join(' · ')
    : [r.number, r.purchase?.ref ? `#${r.purchase.ref}` : ''].filter(Boolean).join(' · ');
  const reason = [REASON_LABELS[r.reason] ?? r.reason, r.reasonNote].filter(Boolean).join(': ');
  const logistics = [PAYER_LABELS[lg.payer] ?? lg.payer, st.label].filter(Boolean).join(' · ');
  return (
    <li>
      <button type="button" className={`${local.returnCard} ${prio === 'critica' ? local.cardUrgent : ''}`} onClick={() => onOpen?.(r.id)}>
        <div className={local.cardTop}>
          <span className={`${local.number} num`}>{order}</span>
          <span className={local.cardChips}>
            {isLoc && <span className={local.localBadge}>CAMBIO LOCAL</span>}
            <Chip tone={st.tone}>{st.label}</Chip>
          </span>
        </div>
        <div className={local.cardType}>
          {typeLabel(r)}
          {' · '}
          <span className={local[`prio-${prio}`]}>{PRIORITY_LABELS[prio]}</span>
          {r.customer?.name ? <span className={styles.muted}> · {r.customer.name}</span> : null}
          {r.late ? <span className={local.late}><Chip tone="removed">Fuera de plazo</Chip></span> : null}
          {r.busy ? <span className={local.busy}> · procesando</span> : null}
        </div>
        <div className={local.cardFields}>
          <Field label="Producto">{productSummary(r)}</Field>
          <Field label="Motivo">{reason}</Field>
          {r.kind === 'cambio' && <Field label="Reemplazo">{replacementSummary(r)}</Field>}
          <Field label="Logística / estado">{logistics}</Field>
          <Field label="Responsable">{String(r.assignee ?? '').trim() || 'Sin asignar'}</Field>
          <Field label="Antigüedad">{ageText(toMs(r.createdAt), now)}</Field>
        </div>
      </button>
    </li>
  );
}
