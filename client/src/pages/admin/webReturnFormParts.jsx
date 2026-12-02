// Secciones del formulario de carga y edición de un cambio web (sin estado propio).
import { useRef } from 'react';
import { formatMoney } from '../../lib/labels.js';
import { toMs } from '../../lib/format.js';
import { FILE_ACCEPT, MODE_LABELS, ORIGIN_OPTIONS, PAYER_LABELS, ZONE_LABELS } from '../../lib/webReturns.js';
import { Chip } from '../../components/ui.jsx';
import ProductSearch from '../../components/ProductSearch.jsx';
import styles from './admin.module.css';
import local from './webReturns.module.css';

const dayFmt = new Intl.DateTimeFormat('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Argentina/Buenos_Aires' });
const formatDay = (v) => { const ms = toMs(v); return ms == null ? '—' : dayFmt.format(ms); };

export function Section({ n, title, children, aside }) {
  return (
    <section className={styles.card}>
      <div className={local.cardHead}>
        <h2 className={styles.cardTitle}>{n}. {title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function PurchaseSection({ tnText, onTnText, onSearch, searching, preview, late, stale }) {
  const c = preview?.tn?.customer ?? {};
  return (
    <Section n={1} title="Pedido de Tienda Nube" aside={preview && late ? <Chip tone="removed">Fuera de plazo</Chip> : null}>
      <div className={local.formRow}>
        <label className="field">
          <span className="field-label">N° de pedido *</span>
          <input
            className="input num" inputMode="numeric" placeholder="Ej.: 12345" value={tnText}
            onChange={(e) => onTnText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onSearch(); } }}
          />
        </label>
        <button type="button" className="btn btn-secondary" disabled={searching || !tnText.trim()} onClick={onSearch}>
          {searching ? 'Buscando…' : 'Buscar'}
        </button>
      </div>
      {stale && <p className={styles.hint}>Cambiaste el número: tocá Buscar para leer ese pedido.</p>}
      {preview && (
        <div className={`${styles.kv} ${local.kv}`}>
          <div><span>Cliente</span><span className={local.kvValue}>{c.name || '—'}</span></div>
          <div><span>Teléfono</span><span className={local.kvValue}>{c.phone || '—'}</span></div>
          <div><span>Email</span><span className={local.kvValue}>{c.email || '—'}</span></div>
          <div><span>Fecha de compra</span><span className={local.kvValue}>{formatDay(preview.purchase?.date)}</span></div>
          <div><span>Plazo</span><span className={local.kvValue}>{late ? 'Fuera de plazo (se puede cargar igual)' : 'Dentro del plazo'}</span></div>
        </div>
      )}
    </Section>
  );
}

export function ReturnLinesSection({ returnable, sel, onToggle, onQty }) {
  return (
    <Section n={2} title="Productos que vuelven">
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead><tr><th /><th>SKU</th><th>Producto</th><th className={styles.right}>Valor</th><th className={styles.right}>Disponible</th><th className={styles.right}>Vuelve</th></tr></thead>
          <tbody>
            {returnable.map((l) => {
              const key = String(l.purchaseLineId);
              const s = sel.find((x) => String(x.purchaseLineId) === key);
              return (
                <tr key={key}>
                  <td><input type="checkbox" aria-label={`Devolver ${l.name}`} checked={!!s} onChange={(e) => onToggle(l, e.target.checked)} /></td>
                  <td className="num">{l.sku}</td>
                  <td className={styles.wrapCell}>{l.name}</td>
                  <td className={`num ${styles.right}`}>{formatMoney(l.unitValue)}</td>
                  <td className={`num ${styles.right}`}>{l.available}</td>
                  <td className={styles.right}>
                    {s ? (
                      <input
                        className={`input num ${local.qty}`} type="number" min={1} max={l.available} step={1}
                        aria-label={`Cantidad de ${l.name}`} value={s.qty}
                        onChange={(e) => onQty(key, e.target.value === '' ? '' : Math.min(Math.max(Math.trunc(Number(e.target.value)) || 1, 1), l.available))}
                      />
                    ) : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

const Radio = ({ name, value, current, label, onChange }) => (
  <label className={styles.check}>
    <input type="radio" name={name} value={value} checked={current === value} onChange={() => onChange(value)} />
    <span>{label}</span>
  </label>
);

export function KindReasonSection({ kind, reason, note, onKind, onReason, onNote }) {
  return (
    <Section n={3} title="Tipo y motivo">
      <div className={styles.grid2}>
        <fieldset className={local.radios}>
          <legend className="field-label">Tipo *</legend>
          <Radio name="kind" value="cambio" current={kind} label="Cambio" onChange={onKind} />
          <Radio name="kind" value="devolucion" current={kind} label="Devolución" onChange={onKind} />
        </fieldset>
        <fieldset className={local.radios}>
          <legend className="field-label">Motivo *</legend>
          <Radio name="reason" value="falla" current={reason} label="Falla" onChange={onReason} />
          <Radio name="reason" value="disconformidad" current={reason} label="Disconformidad" onChange={onReason} />
        </fieldset>
        <label className={`field ${styles.span2}`}>
          <span className="field-label">Nota del motivo</span>
          <input className="input" maxLength={200} placeholder="Ej.: llegó con la pata rota" value={note} onChange={(e) => onNote(e.target.value)} />
        </label>
      </div>
    </Section>
  );
}

export function NewLinesSection({ lines, onAdd, onChange, onRemove }) {
  return (
    <Section n={4} title="Producto nuevo">
      {lines.length > 0 && (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead><tr><th>SKU</th><th>Producto</th><th className={styles.right}>Lista</th><th className={styles.right}>Cant.</th><th className={styles.right}>Precio a cobrar ($)</th><th /></tr></thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={`${l.productId}-${i}`}>
                  <td className="num">{l.sku}</td>
                  <td className={styles.wrapCell}>{l.name}</td>
                  <td className={`num ${styles.right}`}>{l.listPrice != null ? formatMoney(l.listPrice) : '—'}</td>
                  <td className={styles.right}>
                    <input
                      className={`input num ${local.qty}`} type="number" min={1} step={1} aria-label={`Cantidad de ${l.name}`} value={l.qty}
                      onChange={(e) => onChange(i, { qty: e.target.value === '' ? '' : Math.max(Math.trunc(Number(e.target.value)) || 1, 1) })}
                    />
                  </td>
                  <td className={styles.right}>
                    <input className={`input num ${local.money}`} inputMode="decimal" placeholder="0" aria-label={`Precio de ${l.name}`} value={l.price} onChange={(e) => onChange(i, { price: e.target.value })} />
                  </td>
                  <td><button type="button" className="btn btn-ghost btn-sm" onClick={() => onRemove(i)}>Quitar</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className={styles.hint}>Si es el mismo producto que vuelve, el precio arranca en lo que pagó (la diferencia queda en 0); si no, en el precio actual. Se puede cambiar.</p>
      <ProductSearch payMethods={[]} onPick={onAdd} pickLabel="Elegir" />
    </Section>
  );
}

const MODES = ['retiro_domicilio', 'envio_cliente', 'logistica_paga_cliente'];

export function LogisticsSection({ value, defaultPayer, address, zone, onChange, onAddress, onZone }) {
  const set = (key) => (e) => onChange({ [key]: e.target.value });
  const modes = value.mode && !MODES.includes(value.mode) ? [...MODES, value.mode] : MODES;
  return (
    <Section n={5} title="Logística">
      <div className={styles.grid2}>
        <label className="field">
          <span className="field-label">Cómo vuelve *</span>
          <select className="select" value={value.mode} onChange={set('mode')}>
            <option value="">Elegir…</option>
            {modes.map((m) => <option key={m} value={m}>{MODE_LABELS[m] ?? m}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="field-label">Quién paga el envío</span>
          <select className="select" value={value.payer} onChange={set('payer')}>
            <option value="">Según el motivo ({PAYER_LABELS[defaultPayer]})</option>
            {Object.entries(PAYER_LABELS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="field-label">Costo del envío ($)</span>
          <input className="input num" inputMode="decimal" placeholder="0" value={value.cost} onChange={set('cost')} />
        </label>
        <label className="field">
          <span className="field-label">Envío que se le cobra al cliente ($)</span>
          <input className="input num" inputMode="decimal" placeholder="0" value={value.shippingCharge} onChange={set('shippingCharge')} />
        </label>
        <label className={`field ${styles.span2}`}>
          <span className="field-label">Dirección</span>
          <input className="input" value={address} onChange={(e) => onAddress(e.target.value)} placeholder="Se completa con la del pedido" />
        </label>
        <label className="field">
          <span className="field-label">Zona</span>
          <select className="select" value={zone} onChange={(e) => onZone(e.target.value)}>
            {Object.entries(ZONE_LABELS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </label>
      </div>
    </Section>
  );
}

export function DestinationSection({ lines, destinations, suggested, onDest }) {
  const sugName = destinations.find((d) => d.id === suggested)?.label;
  return (
    <Section n={6} title="Destino de la devolución">
      {sugName && <p className={styles.hint}>Sugerido según el motivo: {sugName}.</p>}
      {lines.length === 0 ? <p className={styles.muted}>Elegí primero qué productos vuelven.</p> : (
        <div className={`${styles.kv} ${local.kv}`}>
          {lines.map((l) => (
            <div key={String(l.purchaseLineId)} className={local.destRow}>
              <span>{l.qty} × {l.sku} {l.name}</span>
              <select className={`select ${local.destSelect}`} aria-label={`Destino de ${l.name}`} value={l.destinationId} onChange={(e) => onDest(String(l.purchaseLineId), e.target.value)}>
                <option value="">Elegir…</option>
                {destinations.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
              </select>
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}

export function EvidenceSection({ files, existing, onFiles, onRemove, reason }) {
  const input = useRef(null);
  return (
    <Section
      n={7} title="Evidencia"
      aside={<button type="button" className="btn btn-secondary btn-sm" onClick={() => input.current?.click()}>Agregar archivos</button>}
    >
      <input
        ref={input} type="file" accept={FILE_ACCEPT} multiple hidden
        onChange={(e) => { const list = [...(e.target.files ?? [])]; e.target.value = ''; if (list.length) onFiles(list); }}
      />
      {existing > 0 && <p className={styles.hint}>Ya tiene {existing} archivo{existing === 1 ? '' : 's'} cargado{existing === 1 ? '' : 's'}.</p>}
      {files.length === 0 ? <p className={styles.muted}>Sin archivos nuevos.</p> : (
        <ul className={local.fileList}>
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`}>
              <span>{f.name}</span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => onRemove(i)}>Quitar</button>
            </li>
          ))}
        </ul>
      )}
      <p className={styles.hint}>
        Fotos, videos o PDF de hasta 15 MB. Se suben al guardar.
        {reason === 'falla' ? ' En una falla hacen falta antes de aprobar.' : ''}
      </p>
    </Section>
  );
}

export function OriginSection({ value, onChange }) {
  return (
    <Section n={8} title="Origen del producto">
      <label className="field">
        <span className="field-label">Origen</span>
        <select className="select" value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">Sin dato</option>
          {ORIGIN_OPTIONS.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      </label>
    </Section>
  );
}

export function MoneyPreview({ m, kind }) {
  return (
    <section className={styles.card}>
      <div className={local.cardHead}>
        <h2 className={styles.cardTitle}>Montos</h2>
        <span className={styles.muted}>Estimado: lo calcula el servidor</span>
      </div>
      <div className={`${styles.kv} ${local.kv}`}>
        <div><span>Vuelve</span><span className={`num ${local.kvValue}`}>{formatMoney(m.returnValue)}</span></div>
        {kind === 'cambio' && <div><span>Productos nuevos</span><span className={`num ${local.kvValue}`}>{formatMoney(m.newValue)}</span></div>}
        <div><span>Diferencia a cobrar</span><span className={`num ${local.kvValue}`}>{formatMoney(m.differenceToCollect)}</span></div>
        <div><span>Reintegro pendiente</span><span className={`num ${local.kvValue}`}>{formatMoney(m.refundPending)}</span></div>
      </div>
    </section>
  );
}
