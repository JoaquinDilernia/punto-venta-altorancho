// Gestión de una solicitud: prioridad, responsable, conversación del bot y
// notas internas. Se puede usar en cualquier estado.
import { useEffect, useId, useState } from 'react';
import { formatDateTime } from '../../lib/format.js';
import {
  PRIORITIES, PRIORITY_LABELS, addWebReturnNote, conversationUrl, fetchAdminNames, priorityOf, updateWebReturnMeta,
} from '../../lib/webReturns.js';
import { Notice } from '../../components/ui.jsx';
import { Card } from './webReturnSections.jsx';
import styles from './admin.module.css';
import local from './webReturns.module.css';

const MAX_NOTE = 2000;

// `onSaved()` recarga el detalle. `disabled` mientras corre otra acción.
export function ManageCard({ r, disabled, onSaved }) {
  const listId = useId();
  const [admins, setAdmins] = useState([]);
  const [priority, setPriority] = useState(priorityOf(r));
  const [assignee, setAssignee] = useState(r.assignee ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');

  // Al recargar el detalle se toman los valores guardados.
  const savedPriority = priorityOf(r);
  const savedAssignee = r.assignee ?? '';
  useEffect(() => { setPriority(savedPriority); }, [savedPriority]);
  useEffect(() => { setAssignee(savedAssignee); }, [savedAssignee]);
  useEffect(() => {
    let alive = true;
    fetchAdminNames().then((names) => { if (alive) setAdmins(names); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  const save = async (body) => {
    setSaving(true);
    setError('');
    setOk('');
    try {
      await updateWebReturnMeta(r.id, body);
      setOk('Guardado');
      onSaved?.();
    } catch (err) {
      setError(err.message);
      if (body.priority) setPriority(savedPriority);
    } finally {
      setSaving(false);
    }
  };

  const changePriority = (value) => { setPriority(value); if (value !== savedPriority) save({ priority: value }); };
  const cleanAssignee = assignee.trim();
  const assigneeChanged = cleanAssignee !== String(savedAssignee).trim();
  const saveAssignee = () => save({ assignee: cleanAssignee || null });
  const url = conversationUrl(r.botConversationId);
  const lock = disabled || saving;

  return (
    <Card
      title="Gestión"
      aside={url ? <a className="btn btn-secondary btn-sm" href={url} target="_blank" rel="noreferrer">Abrir conversación</a> : null}
    >
      <Notice kind="error" onClose={error ? () => setError('') : undefined}>{error}</Notice>
      <div className={local.metaGrid}>
        <label className="field">
          <span className="field-label">Prioridad</span>
          <select className="select" value={priority} disabled={lock} onChange={(e) => changePriority(e.target.value)}>
            {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="field-label">Responsable</span>
          <input
            className="input" list={listId} value={assignee} disabled={lock} placeholder="Sin asignar"
            onChange={(e) => { setAssignee(e.target.value); setOk(''); }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (assigneeChanged) saveAssignee(); } }}
          />
          <datalist id={listId}>{admins.map((n) => <option key={n} value={n} />)}</datalist>
        </label>
      </div>
      <div className={styles.rowActions}>
        {assigneeChanged && (
          <button type="button" className="btn btn-primary btn-sm" disabled={lock} onClick={saveAssignee}>
            {saving ? 'Guardando…' : (cleanAssignee ? 'Asignar responsable' : 'Quitar responsable')}
          </button>
        )}
        {ok && !assigneeChanged && <span className={styles.muted}>{ok}</span>}
      </div>
      {!url && <p className={styles.hint}>Sin conversación del bot (carga manual o por la web).</p>}
    </Card>
  );
}

// Notas internas: nunca se le muestran al cliente.
export function NotesCard({ r, disabled, onSaved }) {
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const list = [...(r.notes ?? [])].reverse();
  const clean = text.trim();

  const add = async (e) => {
    e.preventDefault();
    if (!clean) return;
    setSaving(true);
    setError('');
    try {
      await addWebReturnNote(r.id, clean);
      setText('');
      onSaved?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card title="Notas internas" aside={<span className={styles.muted}>No las ve el cliente</span>}>
      <Notice kind="error" onClose={error ? () => setError('') : undefined}>{error}</Notice>
      {list.length === 0 ? <p className={styles.muted}>Todavía no hay notas.</p> : (
        <ul className={local.notes}>
          {list.map((n, i) => (
            <li key={`${n.at?._seconds ?? n.at ?? ''}-${i}`}>
              <span className={styles.muted}>{n.by || '—'} · {formatDateTime(n.at)}</span>
              <span className={local.noteText}>{n.text}</span>
            </li>
          ))}
        </ul>
      )}
      <form className={local.noteForm} onSubmit={add}>
        <textarea
          className="input" rows={3} maxLength={MAX_NOTE} value={text} disabled={disabled || saving}
          placeholder="Ej.: llamé al cliente, retira el jueves" aria-label="Nueva nota interna"
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" className="btn btn-secondary btn-sm" disabled={disabled || saving || !clean}>
          {saving ? 'Guardando…' : 'Agregar nota'}
        </button>
      </form>
    </Card>
  );
}
