import { useState } from 'react';
import { formatMoney } from '../../lib/labels.js';
import { Notice } from '../../components/ui.jsx';
import styles from './caja.module.css';

// Gift cards de Tiendanube como parte del pago. `onAdd(code)` y `onRemove(code)`
// devuelven una promesa que rechaza con el mensaje de la API si falla.
export default function GiftCardBox({ giftCards = [], editable, busy, onAdd, onRemove, needsInvoice = false }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const disabled = busy || working;

  async function run(fn, onOk) {
    setError('');
    setWorking(true);
    try {
      await fn();
      onOk?.();
    } catch (err) {
      setError(err.message || 'No se pudo completar la operación');
    } finally {
      setWorking(false);
    }
  }
  const add = () => { if (code.trim() && !disabled) run(() => onAdd(code.trim().toUpperCase()), () => setCode('')); };

  return (
    <section className={styles.paySection}>
      <h3 className={styles.sectionLabel}>Gift card</h3>
      {editable && (
        <div className={styles.couponRow}>
          <input
            className="input input-sm"
            aria-label="Código de gift card"
            placeholder="Código de gift card"
            value={code}
            disabled={disabled}
            onChange={(e) => setCode(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }}
          />
          <button type="button" className="btn btn-secondary btn-sm" disabled={disabled || !code.trim()} onClick={add}>
            {working ? 'Validando…' : 'Validar'}
          </button>
        </div>
      )}
      <Notice kind="error">{error}</Notice>
      {giftCards.map((g) => (
        <p key={g.code} className={styles.payLine}>
          <span>{g.code} — <strong className="num">{formatMoney(g.amount)}</strong></span>
          {editable && <button type="button" className={styles.linkBtn} disabled={!editable || disabled} onClick={() => run(() => onRemove(g.code))}>Quitar</button>}
        </p>
      ))}
      {needsInvoice && giftCards.length > 0 && <p className={styles.hint}>Con gift card la venta va con factura</p>}
    </section>
  );
}
