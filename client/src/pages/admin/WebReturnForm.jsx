// Carga manual de un cambio o devolución web (Mili escribe el N° de pedido de
// Tienda Nube) y edición de una solicitud pendiente. Los montos son una
// estimación: el servidor recalcula todo desde Tienda Nube y Odoo.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api.js';
import { toMs } from '../../lib/format.js';
import {
  MAX_FILE_BYTES, destinationsOf, estimateMoney, isLateEstimate, suggestedDestination, uploadWebReturnFile,
} from '../../lib/webReturns.js';
import { Notice } from '../../components/ui.jsx';
import { shippingAmount } from '../../components/ShippingFields.jsx';
import { numberText, useApiData } from './adminParts.jsx';
import {
  DestinationSection, EvidenceSection, KindReasonSection, LogisticsSection, MoneyPreview,
  NewLinesSection, OriginSection, PurchaseSection, ReturnLinesSection,
} from './webReturnFormParts.jsx';
import styles from './admin.module.css';
import local from './webReturns.module.css';

const cleanTn = (v) => String(v ?? '').replace(/^[#\s]+/, '').trim();
// Montos escritos a mano ("1.500,50"); vacío es 0. NaN si no se entiende.
const amount = (text) => {
  if (!String(text ?? '').trim()) return 0;
  const { ok, value } = shippingAmount(text);
  return ok ? value : NaN;
};
const moneyText = (n) => (Number(n) ? numberText(n) : '');

function initialState(r) {
  return {
    kind: r?.kind ?? 'cambio',
    reason: r?.reason ?? '',
    reasonNote: r?.reasonNote ?? '',
    productOrigin: r?.productOrigin ?? '',
    sel: (r?.returnLines ?? []).map((l) => ({ purchaseLineId: l.purchaseLineId, qty: l.qty, destinationId: l.destinationId ?? '' })),
    newLines: (r?.newLines ?? []).map((l) => ({ productId: l.productId, sku: l.sku, name: l.name, qty: l.qty, price: moneyText(l.price), listPrice: null })),
    logistics: {
      mode: r?.logistics?.mode ?? '', payer: r?.logistics?.payer ?? '',
      cost: moneyText(r?.logistics?.cost), shippingCharge: moneyText(r?.logistics?.shippingCharge),
    },
    address: r?.customer?.address ?? '',
    zone: r?.customer?.zone ?? 'amba',
  };
}

// `request`: la solicitud a editar (detalle completo); sin ella, carga nueva.
// `onSaved(id, notice)` al terminar; `notice` avisa si falló algún archivo.
export default function WebReturnForm({ request, onCancel, onSaved }) {
  const editing = !!request;
  const settings = useApiData('/admin/settings');
  const web = settings.data?.webReturns;
  const destinations = destinationsOf(web);

  const [f, setF] = useState(() => initialState(request));
  const set = (patch) => setF((s) => ({ ...s, ...patch }));
  const [tnText, setTnText] = useState(request?.purchase?.ref ?? '');
  const [preview, setPreview] = useState(null);
  const [searching, setSearching] = useState(false);
  const [files, setFiles] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const seq = useRef(0);
  const requestId = request?.id ?? null;

  const suggested = suggestedDestination(f.reason, web);

  const search = useCallback(async (raw, { keepLines = false } = {}) => {
    const n = cleanTn(raw);
    if (!n) return;
    const id = ++seq.current;
    setSearching(true);
    setError('');
    try {
      // Al editar, la propia solicitud no descuenta lo disponible.
      const exclude = requestId ? `?exclude=${encodeURIComponent(requestId)}` : '';
      const data = await api(`/admin/web-returns/purchase/${encodeURIComponent(n)}${exclude}`);
      if (id !== seq.current) return;
      setPreview(data);
      setF((s) => {
        const ids = new Set((data.returnable ?? []).map((l) => String(l.purchaseLineId)));
        return {
          ...s,
          sel: keepLines ? s.sel.filter((l) => ids.has(String(l.purchaseLineId))) : [],
          address: keepLines ? s.address : (data.tn?.shippingAddress ?? ''),
        };
      });
    } catch (err) {
      // Se conserva el pedido anterior: si cambió el número, queda marcado para volver a buscar.
      if (id === seq.current) setError(err.message);
    } finally {
      if (id === seq.current) setSearching(false);
    }
  }, [requestId]);

  // Al editar se lee el pedido para conocer lo disponible, sin perder lo elegido.
  const initialRef = request?.purchase?.ref;
  useEffect(() => { if (initialRef) search(initialRef, { keepLines: true }); }, [initialRef, search]);

  const loadedRef = preview?.purchase?.ref ?? null;
  const stale = !!loadedRef && cleanTn(tnText) !== String(loadedRef);
  const sameOrder = editing && String(loadedRef ?? initialRef) === String(initialRef);
  // Al editar sin poder leer el pedido, los productos que vuelven quedan como están.
  const linesLocked = editing && !preview;

  const returnable = preview?.returnable ?? [];
  const lineInfo = (id) => returnable.find((l) => String(l.purchaseLineId) === String(id))
    ?? request?.returnLines?.find((l) => String(l.purchaseLineId) === String(id));
  const selLines = f.sel.map((s) => ({ ...lineInfo(s.purchaseLineId), ...s }));

  const late = sameOrder ? !!request.purchase?.late
    : isLateEstimate(preview?.purchase?.date, new Date((editing && toMs(request.createdAt)) || Date.now()).toISOString(), web);

  const money = estimateMoney({
    kind: f.kind,
    returnLines: selLines,
    newLines: f.newLines.map((l) => ({ qty: l.qty, price: amount(l.price) || 0 })),
    logistics: { shippingCharge: amount(f.logistics.shippingCharge) || 0 },
  });

  // Cambiar el motivo mueve al nuevo sugerido las líneas que seguían el anterior.
  const setReason = (reason) => setF((s) => {
    const before = suggestedDestination(s.reason, web);
    const after = suggestedDestination(reason, web);
    return { ...s, reason, sel: s.sel.map((l) => (!l.destinationId || l.destinationId === before ? { ...l, destinationId: after } : l)) };
  });
  const toggleLine = (l, on) => setF((s) => ({
    ...s,
    sel: on
      ? [...s.sel, { purchaseLineId: l.purchaseLineId, qty: 1, destinationId: suggestedDestination(s.reason, web) }]
      : s.sel.filter((x) => String(x.purchaseLineId) !== String(l.purchaseLineId)),
  }));
  const patchLine = (key, patch) => setF((s) => ({ ...s, sel: s.sel.map((l) => (String(l.purchaseLineId) === key ? { ...l, ...patch } : l)) }));
  // Precio por defecto: si es el mismo producto que vuelve, su valor de compra
  // (la diferencia queda en 0); si no, el precio actual, como en el cambio del local.
  const addNew = (p) => setF((s) => {
    const same = s.sel.map((l) => lineInfo(l.purchaseLineId)).find((l) => l && String(l.productId) === String(p.productId));
    const price = moneyText(same ? same.unitValue : p.basePrice);
    return { ...s, newLines: [...s.newLines, { productId: p.productId, sku: p.sku, name: p.name, qty: 1, price, listPrice: p.basePrice ?? null }] };
  });
  const changeNew = (i, patch) => setF((s) => ({ ...s, newLines: s.newLines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
  const removeNew = (i) => setF((s) => ({ ...s, newLines: s.newLines.filter((_, j) => j !== i) }));

  const addFiles = (list) => {
    const big = list.filter((x) => x.size > MAX_FILE_BYTES);
    setError(big.length ? `Cada archivo puede pesar hasta 15 MB (${big.map((x) => x.name).join(', ')})` : '');
    setFiles((cur) => [...cur, ...list.filter((x) => x.size <= MAX_FILE_BYTES)]);
  };

  function problems() {
    if (!linesLocked && (!preview || stale)) return 'Buscá el pedido de Tienda Nube';
    if (!f.sel.length) return 'Elegí qué producto vuelve';
    if (!linesLocked && f.sel.some((l) => !(Number(l.qty) >= 1) || Number(l.qty) > (lineInfo(l.purchaseLineId)?.available ?? Infinity))) return 'Revisá las cantidades que vuelven';
    if (!f.reason) return 'Elegí el motivo';
    if (f.kind === 'cambio') {
      if (!f.newLines.length) return 'Elegí el producto nuevo';
      if (f.newLines.some((l) => !(Number(l.qty) >= 1))) return 'Revisá las cantidades de los productos nuevos';
      if (f.newLines.some((l) => !(amount(l.price) >= 0))) return 'Precio a cobrar inválido (usá 1.500,50)';
    }
    if (!f.logistics.mode) return 'Elegí cómo vuelve el producto';
    if (!(amount(f.logistics.cost) >= 0) || !(amount(f.logistics.shippingCharge) >= 0)) return 'Monto de envío inválido (usá 1.500,50)';
    if (!linesLocked && f.sel.some((l) => !l.destinationId)) return 'Elegí el destino de cada producto que vuelve';
    return '';
  }

  function body() {
    const reasonChanged = !editing || f.reason !== request.reason;
    const b = {
      kind: f.kind, reason: f.reason,
      reasonLabel: reasonChanged ? f.reason.toUpperCase() : request.reasonLabel,
      reasonNote: f.reasonNote.trim(), productOrigin: f.productOrigin,
      newLines: f.kind === 'cambio'
        ? f.newLines.map((l) => ({ productId: l.productId, sku: l.sku, name: l.name, qty: Number(l.qty), price: amount(l.price) }))
        : [],
      customer: { address: f.address.trim(), zone: f.zone },
      logistics: { mode: f.logistics.mode, payer: f.logistics.payer, cost: amount(f.logistics.cost), shippingCharge: amount(f.logistics.shippingCharge) },
    };
    if (!linesLocked) {
      b.tnNumber = cleanTn(tnText);
      b.returnLines = f.sel.map((l) => ({ purchaseLineId: l.purchaseLineId, qty: Number(l.qty), destinationId: l.destinationId || null }));
    }
    return b;
  }

  const submit = async () => {
    const p = problems();
    if (p) { setError(p); return; }
    setSaving(true);
    setError('');
    let saved;
    try {
      saved = editing
        ? await api(`/admin/web-returns/${encodeURIComponent(request.id)}`, { method: 'PATCH', body: body() })
        : await api('/admin/web-returns', { method: 'POST', body: body() });
    } catch (err) {
      setError(err.message);
      setSaving(false);
      return;
    }
    // La solicitud ya existe: los archivos se suben de a uno y lo que falle se avisa.
    const failed = [];
    for (const file of files) {
      try { await uploadWebReturnFile(saved.id, 'evidence', file); } catch (err) { failed.push(`${file.name}: ${err.message}`); }
    }
    setSaving(false);
    onSaved(saved.id, failed.length ? `Se guardó, pero no se pudieron subir estos archivos: ${failed.join(' · ')}` : '');
  };

  return (
    // Sin <form>: el Enter del buscador de productos no tiene que guardar.
    <div className={styles.view}>
      <div><button type="button" className="btn btn-ghost btn-sm" disabled={saving} onClick={onCancel}>← Volver</button></div>
      <header className={styles.viewHead}>
        <h1 className={styles.viewTitle}>{editing ? `Editar ${request.number}` : 'Nueva solicitud'}</h1>
      </header>
      <Notice kind="error">{settings.error}</Notice>

      <div className={local.formGrid}>
        <div className={local.formMain}>
          <PurchaseSection
            tnText={tnText} onTnText={setTnText} onSearch={() => search(tnText, { keepLines: cleanTn(tnText) === String(loadedRef ?? initialRef) })}
            searching={searching} preview={preview} late={late} stale={stale}
          />
          {preview ? (
            <ReturnLinesSection returnable={returnable} sel={f.sel} onToggle={toggleLine} onQty={(key, qty) => patchLine(key, { qty })} />
          ) : linesLocked && !searching && (
            <p className={styles.hint}>No se pudo leer el pedido: los productos que vuelven y sus destinos quedan como están.</p>
          )}
          <KindReasonSection
            kind={f.kind} reason={f.reason} note={f.reasonNote}
            onKind={(kind) => set({ kind })} onReason={setReason} onNote={(reasonNote) => set({ reasonNote })}
          />
          {f.kind === 'cambio' && <NewLinesSection lines={f.newLines} onAdd={addNew} onChange={changeNew} onRemove={removeNew} />}
          <LogisticsSection
            value={f.logistics} defaultPayer={f.reason === 'falla' ? 'altorancho' : 'cliente'}
            address={f.address} zone={f.zone}
            onChange={(patch) => set({ logistics: { ...f.logistics, ...patch } })}
            onAddress={(address) => set({ address })} onZone={(zone) => set({ zone })}
          />
          {!linesLocked && (
            <DestinationSection lines={selLines} destinations={destinations} suggested={suggested} onDest={(key, destinationId) => patchLine(key, { destinationId })} />
          )}
          <EvidenceSection
            files={files} existing={request?.evidence?.length ?? 0} reason={f.reason}
            onFiles={addFiles} onRemove={(i) => setFiles((cur) => cur.filter((_, j) => j !== i))}
          />
          <OriginSection value={f.productOrigin} onChange={(productOrigin) => set({ productOrigin })} />
        </div>
        <aside className={local.formSide}>
          <MoneyPreview m={money} kind={f.kind} />
          <Notice kind="error" onClose={error ? () => setError('') : undefined}>{error}</Notice>
          <div className={styles.rowActions}>
            <button type="button" className="btn btn-secondary" disabled={saving} onClick={onCancel}>Cancelar</button>
            <button type="button" className="btn btn-primary" disabled={saving || searching} onClick={submit}>
              {saving ? 'Guardando…' : editing ? 'Guardar cambios' : 'Crear solicitud'}
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}
