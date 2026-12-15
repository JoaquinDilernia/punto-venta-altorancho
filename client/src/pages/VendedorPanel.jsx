import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api.js';
import { getSession } from '../lib/session.js';
import { DELIVERY_LABELS, ORIGIN_LABELS, formatMoney } from '../lib/labels.js';
import { AppHeader, EmptyState, Notice } from '../components/ui.jsx';
import ProductSearch from '../components/ProductSearch.jsx';
import StockBadges from '../components/StockBadges.jsx';
import LineEditor, { availableFor, defaultLineValue } from '../components/LineEditor.jsx';
import VariosFields, { VARIOS_SKU, VARIOS_TITLE, variosValueOf, variosErrors, variosBody } from '../components/VariosFields.jsx';
import CustomerForm, { EMPTY_CUSTOMER, customerErrors } from '../components/CustomerForm.jsx';
import ShippingFields, { EMPTY_SHIPPING, shippingErrors, shippingBody } from '../components/ShippingFields.jsx';
import ReturnPicker from '../components/ReturnPicker.jsx';
import ReturnLines from '../components/ReturnLines.jsx';
import PriceListPicker from '../components/PriceListPicker.jsx';
import { priceListOf, priceListTagError } from '../lib/priceLists.js';
import { returnBody, roughNet, holderDocsOf, holderDiffers } from '../lib/returns.js';
import styles from './VendedorPanel.module.css';

const activeLinesOf = (cart) => (cart?.lines ?? []).filter((l) => l.status !== 'eliminado');

// Hoja inferior para agregar un producto, un Artículo varios (`varios`) o
// editar una línea del carrito (la de Artículo varios edita descripción,
// precio y cantidad). Los errores del servidor se muestran adentro, sin
// perder lo elegido.
function LineSheet({ product, line, varios = false, locales, ownLocalId, onConfirm, onClose }) {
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
      <div className={styles.sheet} role="dialog" aria-modal="true" aria-label={adding ? 'Agregar al carrito' : 'Editar línea'} onClick={(e) => e.stopPropagation()}>
        <div className={styles.sheetHead}>
          <div className={styles.sheetTitle}>
            <p className={styles.sku}>{shown.sku}</p>
            <h2>{shown.name}</h2>
          </div>
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Cerrar">×</button>
        </div>
        <div className={styles.sheetBody}>
          {custom ? <VariosFields value={value} onChange={setValue} autoFocus /> : (
            <>
              {product && <StockBadges stock={product.stock} />}
              <LineEditor stock={product?.stock ?? null} locales={locales} ownLocalId={ownLocalId} value={value} onChange={setValue} />
            </>
          )}
          <Notice kind="error">{noStock ? 'Sin stock disponible en ninguna ubicación' : error}</Notice>
        </div>
        <div className={styles.sheetActions}>
          <button type="button" className="btn btn-secondary btn-lg" onClick={onClose}>Cancelar</button>
          <button type="button" className="btn btn-primary btn-lg" onClick={confirm} disabled={saving || missingLocal || noStock}>
            {saving ? 'Guardando…' : adding ? 'Agregar' : 'Guardar'}
          </button>
        </div>
      </div>
    </div>
  );
}

function CartLine({ line, localName, busy, onlyLine, onQty, onEdit, onRemove }) {
  const promo = line.promoPrice != null && line.promoPrice < line.fullPrice;
  return (
    <li className={styles.line}>
      <div className={styles.lineMain}>
        <p className={styles.lineName}>{line.name}</p>
        <p className={styles.lineMeta}>
          {line.sku} · {ORIGIN_LABELS[line.origin]} · {DELIVERY_LABELS[line.delivery]}
          {line.delivery === 'retira_otro_local' && line.pickupLocalId ? ` (${localName(line.pickupLocalId)})` : ''}
          {line.toManufacture ? ' · A fabricar (30 días)' : ''}
        </p>
        <p className={`${styles.linePrice} num`}>
          <span>{formatMoney(line.basePrice)} × {line.qty}</span>
          {promo && <s>{formatMoney(line.fullPrice)}</s>}
          <strong>{formatMoney(line.basePrice * line.qty)}</strong>
        </p>
      </div>
      <div className={styles.lineActions}>
        <div className={styles.qty}>
          <button type="button" className="btn btn-secondary" aria-label="Menos" disabled={busy || line.qty <= 1} onClick={() => onQty(line, line.qty - 1)}>−</button>
          <span className="num">{line.qty}</span>
          <button type="button" className="btn btn-secondary" aria-label="Más" disabled={busy} onClick={() => onQty(line, line.qty + 1)}>+</button>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => onEdit(line)}>Editar</button>
        <button type="button" className="btn btn-danger btn-sm" disabled={busy || onlyLine} title={onlyLine ? 'Es la única línea: usá Vaciar carrito' : undefined} onClick={() => onRemove(line)}>Quitar</button>
        {onlyLine && <span className={styles.lineHint}>Única línea: usá Vaciar carrito</span>}
      </div>
    </li>
  );
}

export default function VendedorPanel() {
  const user = getSession('vendedor')?.user;
  const [config, setConfig] = useState(null);
  const [carts, setCarts] = useState([]);
  const [activeCartId, setActiveCartId] = useState(null);
  const [drafts, setDrafts] = useState({}); // cliente y envío por carrito
  const [notice, setNotice] = useState({ kind: 'error', text: '' });
  const [sent, setSent] = useState('');
  const [sheet, setSheet] = useState(null); // { product } | { varios: true } | { line }
  const [busy, setBusy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [loading, setLoading] = useState(true);
  const [picker, setPicker] = useState(false);
  const [nextList, setNextList] = useState('normal'); // lista del próximo carrito (todavía sin crear)

  useEffect(() => {
    let alive = true;
    Promise.all([api('/config'), api('/carts')])
      .then(([cfg, mine]) => {
        if (!alive) return;
        setConfig(cfg);
        setCarts(mine);
        setActiveCartId(mine[0]?.id ?? null);
      })
      .catch((err) => alive && setNotice({ kind: 'error', text: err.message }))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, []);

  const locales = config?.locales ?? [];
  const localName = useCallback((id) => locales.find((l) => l.id === id)?.name ?? id, [locales]);
  const payMethods = useMemo(
    () => (config?.paymentMethods ?? []).filter((m) => m.active !== false && m.discountPct > 0),
    [config],
  );

  const cart = carts.find((c) => c.id === activeCartId) ?? null;
  const lines = activeLinesOf(cart);
  const total = lines.reduce((sum, l) => sum + l.basePrice * l.qty, 0);
  const hasEnvio = lines.some((l) => l.delivery === 'envio');
  const priceList = cart ? priceListOf(cart) : nextList;
  const directorio = priceList === 'directorio';
  const returnLines = cart?.returnLines ?? [];
  const exchange = returnLines.length > 0;
  const net = roughNet(lines, returnLines);
  const draft = (cart && drafts[cart.id]) || { customer: EMPTY_CUSTOMER, shipping: EMPTY_SHIPPING };
  const holderDoc = holderDocsOf(returnLines)[0] ?? '';
  const holderChanged = holderDiffers(returnLines, draft.customer.docNumber);
  const holderReason = draft.holderReason ?? '';
  const setHolderReason = (id) => (text) => setDrafts((prev) => {
    const cur = prev[id] ?? { customer: EMPTY_CUSTOMER, shipping: EMPTY_SHIPPING };
    return { ...prev, [id]: { ...cur, holderReason: text } };
  });
  // Actualización funcional: lo que se escribe mientras una búsqueda está en vuelo no se pierde.
  // `change` es un objeto de campos o una función (último valor) -> campos.
  const draftUpdater = (id, key) => (change) => setDrafts((prev) => {
    const cur = prev[id] ?? { customer: EMPTY_CUSTOMER, shipping: EMPTY_SHIPPING };
    const fields = typeof change === 'function' ? change(cur[key]) : change;
    return { ...prev, [id]: { ...cur, [key]: { ...cur[key], ...fields } } };
  });

  // La respuesta del servidor trae el pedido completo: reemplaza al local.
  const putCart = (order) => setCarts((prev) => (prev.some((c) => c.id === order.id)
    ? prev.map((c) => (c.id === order.id ? order : c))
    : [...prev, order]));

  async function cartOp(fn) {
    setBusy(true);
    setNotice({ kind: 'error', text: '' });
    try {
      return await fn();
    } catch (err) {
      setNotice({ kind: 'error', text: err.message });
      return null;
    } finally {
      setBusy(false);
    }
  }

  const lineBody = (v) => ({
    productId: v.productId, qty: v.qty, origin: v.origin, delivery: v.delivery, pickupLocalId: v.pickupLocalId, toManufacture: v.toManufacture === true,
  });

  // `line`: producto del catálogo (lineBody) o Artículo varios (variosBody).
  async function addLine(line) {
    const order = cart
      ? await api(`/carts/${cart.id}/lines`, { method: 'POST', body: { line } })
      : await api('/carts', { method: 'POST', body: { line, priceList: nextList } });
    putCart(order);
    setActiveCartId(order.id);
    setSent('');
    setNotice({ kind: 'error', text: '' });
    setSheet(null);
  }

  async function editLine(line, v) {
    const order = await api(`/orders/${cart.id}/lines/${line.lineId}`, {
      method: 'PATCH',
      body: line.custom
        ? { description: v.description, price: v.price, qty: v.qty }
        : { qty: v.qty, origin: v.origin, delivery: v.delivery, pickupLocalId: v.pickupLocalId, toManufacture: v.toManufacture === true },
    });
    putCart(order);
    setNotice({ kind: 'error', text: '' });
    setSheet(null);
  }

  // Lo que vuelve: la primera línea crea el carrito; las demás se suman al activo.
  // Si falla, tira: el error se ve dentro del buscador de compras.
  async function pickReturn(purchase, purchaseLine, values) {
    const body = returnBody(purchase, purchaseLine, values);
    setBusy(true);
    try {
      const order = cart
        ? await api(`/orders/${cart.id}/return-lines`, { method: 'POST', body })
        : await api('/returns/carts', { method: 'POST', body });
      putCart(order);
      setActiveCartId(order.id);
      setSent('');
      setNotice({ kind: 'error', text: '' });
      setConfirmDiscard(false);
      setPicker(false);
    } finally {
      setBusy(false);
    }
  }

  const editReturn = (rl, changes) => cartOp(async () => {
    putCart(await api(`/orders/${cart.id}/return-lines/${rl.rlId}`, { method: 'PATCH', body: changes }));
  });

  const removeReturn = (rl) => cartOp(async () => {
    putCart(await api(`/orders/${cart.id}/return-lines/${rl.rlId}`, { method: 'DELETE' }));
  });

  const changeQty = (line, qty) => cartOp(async () => {
    putCart(await api(`/orders/${cart.id}/lines/${line.lineId}`, { method: 'PATCH', body: { qty } }));
  });

  // Sin carrito queda elegida para el próximo; con carrito, el servidor recalcula los precios.
  const changeList = (id) => (cart
    ? cartOp(async () => putCart(await api(`/orders/${cart.id}/price-list`, { method: 'PUT', body: { priceList: id } })))
    : setNextList(id));

  const removeLine = (line) => cartOp(async () => {
    putCart(await api(`/orders/${cart.id}/lines/${line.lineId}`, { method: 'DELETE' }));
  });

  const discard = () => cartOp(async () => {
    await api(`/carts/${cart.id}`, { method: 'DELETE' });
    setCarts((prev) => prev.filter((c) => c.id !== cart.id));
    setActiveCartId(null);
    setNextList('normal');
    setConfirmDiscard(false);
  });

  function submit() {
    const errors = [...customerErrors(draft.customer)];
    if (hasEnvio) errors.push(...shippingErrors(draft.shipping));
    if (holderChanged && !holderReason.trim()) errors.push('Escribí el motivo del cambio de titular');
    const tagError = priceListTagError(priceList, draft.customer, config?.settings);
    if (tagError) errors.push(tagError);
    if (errors.length) {
      setNotice({ kind: 'error', text: errors.join('. ') });
      return;
    }
    setSubmitting(true);
    cartOp(async () => {
      const body = { customer: draft.customer };
      if (hasEnvio) body.shipping = shippingBody(draft.shipping);
      if (holderChanged) body.holderChangeReason = holderReason.trim();
      const order = await api(`/carts/${cart.id}/submit`, { method: 'POST', body });
      setCarts((prev) => prev.filter((c) => c.id !== cart.id));
      setActiveCartId(null);
      setNextList('normal');
      setSent(`${order.number ?? cart.number} enviado a caja`);
    }).finally(() => setSubmitting(false));
  }

  function selectCart(id) {
    setActiveCartId(id);
    if (!id) setNextList('normal');
    setConfirmDiscard(false);
    setSent('');
    setNotice({ kind: 'error', text: '' });
  }

  const ownLocale = locales.find((l) => l.id === user?.localId);
  const localLabel = ownLocale?.name;
  const closePicker = useCallback(() => setPicker(false), []);

  return (
    <div className={styles.page}>
      <AppHeader panel="vendedor" userName={[user?.name, localLabel].filter(Boolean).join(' · ')} />
      <div className={styles.strip}>
        <p className={styles.who}>{[user?.name, localLabel].filter(Boolean).join(' · ')}</p>
        {carts.length > 0 && (
          <nav className={styles.carts} aria-label="Carritos abiertos">
            {carts.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`${styles.cartTab} ${c.id === activeCartId ? styles.cartTabOn : ''}`}
                aria-current={c.id === activeCartId ? 'true' : undefined}
                onClick={() => selectCart(c.id)}
              >
                {c.number}
                <span className={styles.cartCount} aria-label={`${activeLinesOf(c).length} productos`}>{activeLinesOf(c).length}</span>
              </button>
            ))}
          </nav>
        )}
        {(cart || config) && (
          <div className={styles.stripActions}>
            {cart && <button type="button" className="btn btn-secondary btn-sm" onClick={() => selectCart(null)}>+ Nuevo cliente</button>}
            {config && (
              <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => setPicker(true)}>Cambio / devolución</button>
            )}
          </div>
        )}
      </div>

      <main className={styles.main}>
        <div className={styles.searchCol}>
          {loading ? <p>Cargando…</p> : (
            <>
              <div className={styles.variosRow}>
                <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => setSheet({ varios: true })}>+ Artículo varios</button>
              </div>
              <ProductSearch payMethods={payMethods} onPick={(product) => setSheet({ product })} />
            </>
          )}
        </div>

        <aside className={styles.cartCol} aria-label="Carrito">
          <div className={styles.cartHead}>
            <h2 className={`${styles.cartTitle} num`}>{cart ? `Carrito ${cart.number}` : 'Carrito'}</h2>
            {lines.length > 0 && (
              <span className={styles.cartMeta}>
                {lines.reduce((s, l) => s + l.qty, 0)} {lines.reduce((s, l) => s + l.qty, 0) === 1 ? 'unidad' : 'unidades'}
              </span>
            )}
          </div>
          {sent && (
            <div className={styles.sent} role="status">
              <span>✓ {sent}</span>
              <small>Buscá un producto para empezar con el próximo cliente.</small>
            </div>
          )}
          {config && (
            <PriceListPicker
              value={priceList}
              settings={config.settings}
              disabled={busy}
              locked={exchange ? 'Los cambios y devoluciones van con lista Normal' : ''}
              onChange={changeList}
            />
          )}
          <Notice kind={notice.kind} onClose={notice.text ? () => setNotice({ kind: 'error', text: '' }) : undefined}>{notice.text}</Notice>

          {!cart && !sent && <EmptyState title="Carrito vacío">Buscá un producto y tocá Agregar, o tocá Cambio / devolución.</EmptyState>}

          {cart && (
            <>
              {exchange && (
                <section className={styles.block} aria-label="Vuelve">
                  <h3 className={styles.blockTitle}>Vuelve</h3>
                  <ReturnLines lines={returnLines} destinations={ownLocale?.returnDestinations ?? []} busy={busy} onEdit={editReturn} onRemove={removeReturn} />
                </section>
              )}
              <section className={styles.block} aria-label="Se lleva">
                {exchange && <h3 className={styles.blockTitle}>Se lleva</h3>}
                {exchange && lines.length === 0 && <p className={styles.blockHint}>Opcional: si se lleva algo, buscalo y tocá Agregar.</p>}
                <ul className={styles.lines}>
                  {lines.map((l) => (
                    <CartLine key={l.lineId} line={l} localName={localName} busy={busy} onlyLine={lines.length <= 1 && !exchange} onQty={changeQty} onEdit={(line) => setSheet({ line })} onRemove={removeLine} />
                  ))}
                </ul>
              </section>

              {hasEnvio && <ShippingFields value={draft.shipping} onChange={draftUpdater(cart.id, 'shipping')} defaultHomeAmount={config?.settings?.homeServiceDefaultAmount} />}
              <CustomerForm
                key={cart.id}
                value={draft.customer}
                onChange={draftUpdater(cart.id, 'customer')}
                localId={cart.localId ?? user?.localId}
                decoradorTagId={config?.settings?.decoradorTagId}
                directorioTagId={config?.settings?.directorioTagId}
                prefillDoc={holderDoc}
                showCredit
                afterDoc={holderChanged && (
                  <label className="field">
                    <span className="field-label">Motivo del cambio de titular (obligatorio)</span>
                    <input
                      className="input"
                      autoComplete="off"
                      maxLength={180}
                      placeholder="La compra está a nombre de otra persona"
                      value={holderReason}
                      onChange={(e) => setHolderReason(cart.id)(e.target.value)}
                    />
                  </label>
                )}
              />

              {confirmDiscard ? (
                <div className={styles.confirm} role="alertdialog" aria-label="Vaciar carrito">
                  <p>¿Vaciar el carrito {cart.number}? Se descartan todas sus líneas.</p>
                  <div className={styles.confirmActions}>
                    <button type="button" className="btn btn-secondary" onClick={() => setConfirmDiscard(false)}>No, volver</button>
                    <button type="button" className="btn btn-danger" disabled={busy} onClick={discard}>Sí, vaciar</button>
                  </div>
                </div>
              ) : (
                <button type="button" className="btn btn-ghost" onClick={() => setConfirmDiscard(true)}>Vaciar carrito</button>
              )}
            </>
          )}
        </aside>
      </main>

      <footer className={styles.bar}>
        {exchange ? (
          <div className={`${styles.barAmount} ${net > 0 ? styles.barPays : net < 0 ? styles.barFavor : styles.barEven}`}>
            <p className={styles.barKicker}>{net > 0 ? 'El cliente paga' : net < 0 ? 'A favor del cliente' : 'Sin diferencia'}</p>
            <p className={`${styles.barTotal} num`}>{formatMoney(Math.abs(net))}</p>
            <p className={`${styles.barSub} num`}>Se lleva {formatMoney(total)} − vuelve {formatMoney(total - net)} · aprox., caja aplica descuentos</p>
          </div>
        ) : (
          <div className={styles.barAmount}>
            <p className={styles.barKicker}>{directorio ? 'Total al costo · no se cobra' : 'Total a pagar'}</p>
            <p className={`${styles.barTotal} num`}>{formatMoney(total)}</p>
            {!directorio && lines.length > 0 && <p className={styles.barSub}>Antes de descuentos por medio de pago</p>}
          </div>
        )}
        <button type="button" className="btn btn-primary btn-lg" disabled={busy || !cart || (lines.length === 0 && !exchange)} onClick={submit}>
          {submitting ? 'Enviando…' : 'Enviar a caja'}
        </button>
      </footer>

      {sheet && (
        <LineSheet
          key={sheet.product?.productId ?? sheet.line?.lineId ?? 'varios'}
          product={sheet.product}
          line={sheet.line}
          varios={sheet.varios === true}
          locales={locales}
          ownLocalId={user?.localId}
          onConfirm={(v) => {
            if (sheet.product) return addLine(lineBody({ ...v, productId: sheet.product.productId }));
            if (sheet.varios) return addLine(v);
            return editLine(sheet.line, v);
          }}
          onClose={() => setSheet(null)}
        />
      )}
      {picker && (
        <ReturnPicker config={config} localId={user?.localId} busy={busy} onPick={pickReturn} onClose={closePicker} variant="sheet" />
      )}
    </div>
  );
}
