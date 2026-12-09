import { useEffect, useState } from 'react';
import { DELIVERY_LABELS, ORIGIN_LABELS, formatMoney } from '../../lib/labels.js';
import { Chip, Notice } from '../../components/ui.jsx';
import StockBadges from '../../components/StockBadges.jsx';
import LineEditor, { availableFor, defaultLineValue } from '../../components/LineEditor.jsx';
import VariosFields, { VARIOS_SKU, VARIOS_TITLE, variosValueOf, variosErrors, variosBody } from '../../components/VariosFields.jsx';
import { KIND_LABELS } from '../../lib/returns.js';
import styles from './caja.module.css';

export const activeLinesOf = (order) => (order?.lines ?? []).filter((l) => l.status !== 'eliminado');

// Etiquetas de entrega del listado de ventas. "Entregado" = todo se entregó en
// el acto (envíos y retiros se entregan en Odoo y la app todavía no lo lee).
export const DELIVERY_TAG_FILTERS = [
  { value: 'todas', label: 'Todas' },
  { value: 'envio', label: 'Envío a domicilio' },
  { value: 'retiro', label: 'Retiro en local' },
  { value: 'entregado', label: 'Entregado' },
];
const DELIVERY_TAG_LABELS = Object.fromEntries(DELIVERY_TAG_FILTERS.map((f) => [f.value, f.label]));
const PICKUPS = ['retira_local', 'retira_otro_local', 'retira_rolon'];

export function deliveryTagsOf(order) {
  const lines = activeLinesOf(order);
  if (!lines.length) return [];
  const tags = [];
  if (lines.some((l) => l.delivery === 'envio')) tags.push('envio');
  if (lines.some((l) => PICKUPS.includes(l.delivery))) tags.push('retiro');
  if (lines.every((l) => l.status === 'entregado')) tags.push('entregado');
  return tags;
}

export function DeliveryTags({ order }) {
  return deliveryTagsOf(order).map((t) => (
    <span key={t} className={`${styles.kindTag} ${t === 'entregado' ? styles.kindTagDone : ''}`}>{DELIVERY_TAG_LABELS[t]}</span>
  ));
}

// Edición de una línea: Artículo varios manda descripción, precio y cantidad; el resto, origen y entrega.
export const lineEditBody = (line, v) => (line.custom
  ? { description: v.description, price: v.price, qty: v.qty }
  : { qty: v.qty, origin: v.origin, delivery: v.delivery, pickupLocalId: v.pickupLocalId, toManufacture: v.toManufacture === true });

export const lineBody = (v) => ({
  productId: v.productId, qty: v.qty, origin: v.origin, delivery: v.delivery, pickupLocalId: v.pickupLocalId, toManufacture: v.toManufacture === true,
});

// Diálogo para agregar un producto (con `product`), un Artículo varios (con
// `varios`) o editar una línea (con `line`; la de Artículo varios edita
// descripción, precio y cantidad). Los errores del servidor se muestran
// adentro sin perder lo elegido.
export function LineDialog({ product, line, varios = false, locales, ownLocalId, onConfirm, onClose }) {
  const custom = varios || line?.custom === true;
  const [value, setValue] = useState(() => {
    if (custom) return variosValueOf(line);
    if (product) return defaultLineValue(product.stock);
    return { qty: line.qty, origin: line.origin, delivery: line.delivery, pickupLocalId: line.pickupLocalId ?? null, toManufacture: line.toManufacture === true };
  });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const missingLocal = !custom && value.delivery === 'retira_otro_local' && !value.pickupLocalId;
  const noStock = Boolean(product) && availableFor(product.stock, value.origin) === 0;

  async function confirm() {
    if (custom) {
      const errors = variosErrors(value);
      if (errors.length) { setError(errors.join('. ')); return; }
    }
    setSaving(true);
    setError('');
    try {
      await onConfirm(custom ? variosBody(value) : { ...value, pickupLocalId: value.delivery === 'retira_otro_local' ? value.pickupLocalId : null });
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  const shown = custom ? { sku: VARIOS_SKU, name: VARIOS_TITLE } : product ?? line;
  const adding = Boolean(product) || varios;
  return (
    <div className={styles.backdrop} onClick={onClose}>
      <div className={styles.dialog} role="dialog" aria-modal="true" aria-label={adding ? (custom ? 'Agregar artículo varios' : 'Agregar producto') : 'Editar línea'} onClick={(e) => e.stopPropagation()}>
        <div className={styles.dialogHead}>
          <div>
            <p className={styles.muted}>{shown.sku}</p>
            <h2 className={styles.dialogTitle}>{shown.name}</h2>
          </div>
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Cerrar">×</button>
        </div>
        <div className={styles.dialogBody}>
          {custom ? <VariosFields value={value} onChange={setValue} autoFocus /> : (
            <>
              {product && <StockBadges stock={product.stock} />}
              <LineEditor stock={product?.stock ?? null} locales={locales} ownLocalId={ownLocalId} value={value} onChange={setValue} />
            </>
          )}
          <Notice kind="error">{noStock ? 'Sin stock disponible en ninguna ubicación' : error}</Notice>
        </div>
        <div className={styles.dialogActions}>
          <button type="button" className="btn btn-secondary btn-lg" onClick={onClose}>Cancelar</button>
          <button type="button" className="btn btn-primary btn-lg" onClick={confirm} disabled={saving || missingLocal || noStock}>
            {saving ? 'Guardando…' : adding ? 'Agregar' : 'Guardar'}
          </button>
        </div>
      </div>
    </div>
  );
}

// Una línea del pedido: cantidad editable, origen/entrega, quitar.
export function LineRow({ line, localName, busy, onlyLine, readOnly, onQty, onEdit, onRemove }) {
  const promo = line.promoPrice != null && line.promoPrice < line.fullPrice;
  return (
    <li className={styles.line}>
      <div className={styles.lineMain}>
        <p className={styles.lineName}>{line.name}</p>
        <p className={styles.muted}>
          {line.sku} · {ORIGIN_LABELS[line.origin]} · {DELIVERY_LABELS[line.delivery]}
          {line.delivery === 'retira_otro_local' && line.pickupLocalId ? ` (${localName(line.pickupLocalId)})` : ''}
          {line.toManufacture ? ' · A fabricar (30 días)' : ''}
          {line.status === 'entregado' && <> <Chip tone="done">Entregado</Chip></>}
        </p>
        <p className={`${styles.muted} num`}>
          {formatMoney(line.basePrice)}
          {promo && <s> {formatMoney(line.fullPrice)}</s>}
        </p>
      </div>
      {readOnly ? (
        <p className={`${styles.lineTotal} num`}>{line.qty} × {formatMoney(line.basePrice)} = <strong>{formatMoney(line.basePrice * line.qty)}</strong></p>
      ) : (
        <div className={styles.lineActions}>
          <div className={styles.qty}>
            <button type="button" className="btn btn-secondary btn-sm" aria-label="Menos" disabled={busy || line.qty <= 1} onClick={() => onQty(line, line.qty - 1)}>−</button>
            <span className="num">{line.qty}</span>
            <button type="button" className="btn btn-secondary btn-sm" aria-label="Más" disabled={busy} onClick={() => onQty(line, line.qty + 1)}>+</button>
          </div>
          <strong className={`${styles.lineTotal} num`}>{formatMoney(line.basePrice * line.qty)}</strong>
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => onEdit(line)}>{line.custom ? 'Editar' : 'Origen y entrega'}</button>
          <button type="button" className="btn btn-danger btn-sm" disabled={busy || onlyLine} title={onlyLine ? 'Es la última línea: no se puede quitar' : undefined} onClick={() => onRemove(line)}>Quitar</button>
        </div>
      )}
    </li>
  );
}

// Etiqueta del tipo de operación (texto, no solo color).
export function KindTag({ kind }) {
  const k = kind ?? 'venta';
  return <span className={`${styles.kindTag} ${k !== 'venta' ? styles.kindTagReturn : ''}`}>{KIND_LABELS[k] ?? k}</span>;
}
