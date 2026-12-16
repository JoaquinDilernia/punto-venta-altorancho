// Bloques de lectura del detalle de un cambio web (sin acciones).
import { formatDateTime, toMs } from '../../lib/format.js';
import { formatMoney } from '../../lib/labels.js';
import {
  CHANNEL_LABELS, HISTORY_LABELS, MODE_LABELS, PAYER_LABELS, PICKING_STATE_LABELS, ZONE_LABELS, estimateMoney, isLocal,
} from '../../lib/webReturns.js';
import { Chip } from '../../components/ui.jsx';
import styles from './admin.module.css';
import local from './webReturns.module.css';

const dayFmt = new Intl.DateTimeFormat('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Argentina/Buenos_Aires' });
const formatDay = (v) => { const ms = toMs(v); return ms == null ? '' : dayFmt.format(ms); };

export function Card({ title, children, aside }) {
  return (
    <section className={styles.card}>
      <div className={local.cardHead}>
        <h2 className={styles.cardTitle}>{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Row({ label, children }) {
  return <div><span>{label}</span><span className={local.kvValue}>{children || '—'}</span></div>;
}

export const destinationName = (r, id) => r.destinations?.find((d) => d.id === id)?.label ?? id ?? '—';
export const localName = (r, id) => r.locales?.find((l) => l.id === id)?.name ?? id ?? '—';

export function CustomerCard({ r }) {
  const c = r.customer ?? {};
  const p = r.purchase ?? {};
  return (
    <Card title="Cliente y compra" aside={p.late ? <Chip tone="removed">Fuera de plazo</Chip> : null}>
      <div className={`${styles.kv} ${local.kv}`}>
        <Row label="Nombre">{c.name}</Row>
        <Row label="Teléfono">{c.phone}</Row>
        <Row label="Email">{c.email}</Row>
        <Row label="Documento">{c.doc}</Row>
        <Row label="Dirección">{c.address}</Row>
        <Row label="Zona">{ZONE_LABELS[c.zone] ?? c.zone}</Row>
        {isLocal(r) ? (
          <>
            <Row label="Compra">En local (CAMBIO LOCAL)</Row>
            <Row label="Local de compra">{p.localName}</Row>
            <Row label="Comprobante">{p.ref}</Row>
          </>
        ) : (
          <>
            <Row label="Pedido Tienda Nube">{p.ref}</Row>
            <Row label="Fecha de compra">{formatDay(p.date)}</Row>
          </>
        )}
        <Row label="Canal">{CHANNEL_LABELS[r.channel] ?? r.channel}</Row>
        <Row label="Creada">{formatDateTime(r.createdAt)}</Row>
      </div>
      {isLocal(r) && (
        <p className={local.note}><strong>Por qué no puede ir al local:</strong> {r.localReason || '—'}</p>
      )}
      {r.reasonNote && <p className={local.note}>{r.reasonNote}</p>}
      {r.rejectReason && <p className={local.error}>Motivo del rechazo: {r.rejectReason}</p>}
    </Card>
  );
}

export function LinesCard({ r }) {
  const ret = r.returnLines ?? [];
  const neu = r.newLines ?? [];
  const requested = r.requestedNewLines ?? [];
  const loc = isLocal(r);
  return (
    <Card title="Productos">
      <h3 className={local.subTitle}>Vuelven</h3>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              {!loc && <th>SKU</th>}
              <th>Producto</th><th>Color</th><th className={styles.right}>Cant.</th><th>Motivo</th>
              {!loc && <><th className={styles.right}>Valor</th><th>Destino</th></>}
            </tr>
          </thead>
          <tbody>
            {ret.map((l, i) => (
              <tr key={`${l.sku ?? l.name}-${i}`}>
                {!loc && <td className="num">{l.sku}</td>}
                <td className={styles.wrapCell}>{l.name}</td>
                <td>{l.color || '—'}</td>
                <td className={`num ${styles.right}`}>{l.qty}</td>
                <td className={styles.wrapCell}>{l.reasonNote || '—'}</td>
                {!loc && (
                  <>
                    <td className={`num ${styles.right}`}>{formatMoney(l.unitValue)}</td>
                    <td>{destinationName(r, l.destinationId)}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {r.kind === 'cambio' && (
        <>
          <h3 className={local.subTitle}>Qué pide de reemplazo</h3>
          {requested.length === 0 ? <p className={styles.muted}>El cliente no indicó qué quiere a cambio.</p> : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead><tr><th>Producto</th><th>Color</th><th className={styles.right}>Cant.</th></tr></thead>
                <tbody>
                  {requested.map((l, i) => (
                    <tr key={`${l.name}-${i}`}>
                      <td className={styles.wrapCell}>{l.name}</td>
                      <td>{l.color || '—'}</td>
                      <td className={`num ${styles.right}`}>{l.qty}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!loc && requested.length > 0 && neu.length === 0 && r.status === 'pendiente_aprobacion' && (
            <p className={styles.hint}>Antes de aprobar, elegí el producto real con Editar.</p>
          )}
        </>
      )}
      {r.kind === 'cambio' && !loc && (
        <>
          <h3 className={local.subTitle}>Productos nuevos</h3>
          {neu.length === 0 ? <p className={styles.muted}>Sin productos nuevos.</p> : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead><tr><th>SKU</th><th>Producto</th><th className={styles.right}>Cant.</th><th className={styles.right}>Precio</th></tr></thead>
                <tbody>
                  {neu.map((l, i) => (
                    <tr key={`${l.sku}-${i}`}>
                      <td className="num">{l.sku}</td>
                      <td className={styles.wrapCell}>{l.name}</td>
                      <td className={`num ${styles.right}`}>{l.qty}</td>
                      <td className={`num ${styles.right}`}>{formatMoney(l.price)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

export function MoneyCard({ r }) {
  const estimated = r.money?.differenceToCollect == null;
  const m = estimated ? estimateMoney(r) : r.money;
  // Cambio pedido por el bot: hasta que se elige el producto nuevo no hay
  // diferencia ni reintegro que calcular (si no, el nuevo contaba como $0).
  const pendingNew = estimated && r.kind === 'cambio' && !(r.newLines ?? []).length;
  return (
    <Card title="Montos" aside={estimated ? <span className={styles.muted}>Estimado hasta aprobar</span> : null}>
      <div className={`${styles.kv} ${local.kv}`}>
        <Row label="Vuelve">{formatMoney(m.returnValue)}</Row>
        {r.kind === 'cambio' && <Row label="Productos nuevos">{pendingNew ? 'Falta elegir (con Editar)' : formatMoney(m.newValue)}</Row>}
        <Row label="Diferencia a cobrar">{pendingNew ? '—' : formatMoney(m.differenceToCollect)}</Row>
        <Row label="Reintegro pendiente">{pendingNew ? '—' : formatMoney(m.refundPending)}</Row>
      </div>
      {r.money?.refundDoneAt && (
        <p className={styles.hint}>
          Reintegro marcado como hecho el {formatDateTime(r.money.refundDoneAt)} por {r.money.refundDoneBy}
          {r.money.refundNote ? `: ${r.money.refundNote}` : ''}
        </p>
      )}
      {pendingNew && <p className={styles.hint}>Si elegís el mismo producto que vuelve, el precio arranca en lo que pagó y la diferencia queda en $ 0.</p>}
      <p className={styles.hint}>El sistema no devuelve plata: el reintegro lo hace facturación y acá solo se marca.</p>
    </Card>
  );
}

function EvidenceItem({ e }) {
  if (!e.url) return <div className={local.evidenceMissing}>No se pudo cargar el archivo</div>;
  if (e.kind === 'image') return <a href={e.url} target="_blank" rel="noreferrer"><img className={local.evidenceMedia} src={e.url} alt="Evidencia" loading="lazy" /></a>;
  if (e.kind === 'video') return <video className={local.evidenceMedia} src={e.url} controls preload="metadata" />;
  return <a className={local.evidenceFile} href={e.url} target="_blank" rel="noreferrer">Ver PDF</a>;
}

export function EvidenceCard({ r, upload }) {
  const list = r.evidence ?? [];
  return (
    <Card title="Evidencia" aside={upload}>
      {list.length === 0 ? <p className={styles.muted}>Sin fotos ni videos.</p> : (
        <div className={local.gallery}>
          {list.map((e, i) => <EvidenceItem key={e.storagePath ?? i} e={e} />)}
        </div>
      )}
    </Card>
  );
}

export function LogisticsCard({ r, upload }) {
  const lg = r.logistics ?? {};
  return (
    <Card title="Logística" aside={upload}>
      <div className={`${styles.kv} ${local.kv}`}>
        <Row label="Cómo vuelve">{MODE_LABELS[lg.mode] ?? lg.mode}</Row>
        <Row label="Paga">{PAYER_LABELS[lg.payer] ?? lg.payer}</Row>
        <Row label="Costo">{lg.cost ? formatMoney(lg.cost) : ''}</Row>
        <Row label="Envío que se cobra">{lg.shippingCharge ? formatMoney(lg.shippingCharge) : ''}</Row>
        {lg.derivedLocalId && <Row label="Local">{localName(r, lg.derivedLocalId)}</Row>}
        <Row label="Etiqueta">
          {lg.labelUrl ? <a href={lg.labelUrl} target="_blank" rel="noreferrer">Ver etiqueta</a> : (lg.labelPath ? 'No se pudo cargar' : '')}
        </Row>
      </div>
    </Card>
  );
}

export function OdooCard({ r, retry }) {
  const steps = r.odoo?.steps ?? {};
  const docs = [];
  if (steps.saleOrder) docs.push({ key: 'so', label: 'Pedido de cambio', name: steps.saleOrder.name ?? `#${steps.saleOrder.id}` });
  for (const [key, p] of Object.entries(steps.pickings ?? {})) {
    const dest = key.split(':')[2];
    const state = PICKING_STATE_LABELS[p.state] ?? p.state;
    docs.push({ key, label: `Devolución a ${destinationName(r, dest)}`, name: `${p.name ?? `#${p.id}`}${state ? ` (${state})` : ''}` });
  }
  const attached = steps.evidence?.attachmentIds?.length ?? 0;
  if (attached) docs.push({ key: 'ev', label: 'Evidencia adjunta', name: `${attached} archivo${attached === 1 ? '' : 's'}` });
  return (
    <Card title="Odoo">
      {r.odoo?.error && (
        <div className={local.errorBox}>
          <p className={local.error}>{r.odoo.error.message}{r.odoo.error.at ? ` (${formatDateTime(r.odoo.error.at)})` : ''}</p>
          {retry}
        </div>
      )}
      {docs.length === 0 ? <p className={styles.muted}>Todavía no hay documentos en Odoo.</p> : (
        <div className={`${styles.kv} ${local.kv}`}>
          {docs.map((d) => <Row key={d.key} label={d.label}>{d.name}</Row>)}
        </div>
      )}
    </Card>
  );
}

export function HistoryCard({ r }) {
  const list = [...(r.history ?? [])].reverse();
  return (
    <Card title="Historial">
      <ul className={local.history}>
        {list.map((h, i) => (
          <li key={i}>
            <span>{HISTORY_LABELS[h.action] ?? h.action}{h.by ? ` · ${h.by}` : ''}</span>
            <span className={`num ${styles.muted}`}>{formatDateTime(h.at)}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
