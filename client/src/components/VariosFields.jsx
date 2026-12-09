import { shippingAmount } from './ShippingFields.jsx';
import styles from './LineEditor.module.css';

// Artículo varios (ARTVARIOS): algo que no está en el catálogo, con
// descripción y precio por unidad con IVA a mano. Sale siempre del stock del
// local y se lo lleva ahora; los descuentos del pago se aplican igual. El
// servidor vuelve a validar todo.
export const VARIOS_SKU = 'ARTVARIOS';
export const VARIOS_TITLE = 'Artículo varios';
const DESCRIPTION_MAX = 120;

const priceText = (n) => (n == null ? '' : String(n).replace('.', ','));

// Valores iniciales del formulario: vacío para agregar, la línea para editar.
export const variosValueOf = (line) => (line
  ? { description: line.name ?? '', price: priceText(line.basePrice), qty: line.qty }
  : { description: '', price: '', qty: 1 });

// Mismas reglas que el backend (buildVariosLine).
export function variosErrors(v) {
  const errors = [];
  if (!v.description.trim()) errors.push('Escribí qué es');
  const { ok, value } = shippingAmount(v.price);
  if (!ok || !(Math.round(value * 100) > 0)) errors.push('Escribí el precio con IVA (mayor a 0)');
  if (!Number.isInteger(v.qty) || v.qty < 1) errors.push('Cantidad inválida');
  return errors;
}

// Lo que se manda al servidor (agregar o editar la línea).
export const variosBody = (v) => ({ kind: 'varios', description: v.description.trim(), price: shippingAmount(v.price).value, qty: v.qty });

export default function VariosFields({ value, onChange, autoFocus = false }) {
  const set = (changes) => onChange({ ...value, ...changes });
  const setQty = (n) => set({ qty: Math.max(1, Math.floor(Number(n)) || 1) });
  return (
    <div className={styles.editor}>
      <label className="field">
        <span className="field-label">Descripción</span>
        <input
          className="input"
          autoComplete="off"
          autoFocus={autoFocus}
          maxLength={DESCRIPTION_MAX}
          placeholder="Escribí qué es (ej.: Estrellas vacías)"
          value={value.description}
          onChange={(e) => set({ description: e.target.value })}
        />
      </label>
      <label className="field">
        <span className="field-label">Precio con IVA (por unidad, $)</span>
        <input
          className="input num"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          value={value.price}
          onChange={(e) => set({ price: e.target.value })}
        />
      </label>
      <div className={styles.group}>
        <span className="field-label">Cantidad</span>
        <div className={styles.stepper}>
          <button type="button" className="btn btn-secondary" aria-label="Menos" onClick={() => setQty(value.qty - 1)} disabled={value.qty <= 1}>−</button>
          <input className="input num" type="number" inputMode="numeric" min="1" aria-label="Cantidad" value={value.qty} onChange={(e) => setQty(e.target.value)} />
          <button type="button" className="btn btn-secondary" aria-label="Más" onClick={() => setQty(value.qty + 1)}>+</button>
        </div>
      </div>
      <p className="field-label">Sale del stock del local y se lo lleva ahora. Los descuentos del medio de pago se aplican igual.</p>
    </div>
  );
}
