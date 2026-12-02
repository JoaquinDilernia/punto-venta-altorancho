import { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';
import { Notice } from '../../components/ui.jsx';
import { OdooSelect, useApiData } from './adminParts.jsx';
import { parseMoney } from '../caja/money.js';
import styles from './admin.module.css';

const pickingName = (o) => (Array.isArray(o.warehouse_id) ? `${o.warehouse_id[1]} · ${o.name}` : o.name);

// Fecha AAAA-MM-DD que existe (lo mismo que valida el backend).
const validDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;

function toForm(s) {
  return {
    rolonWarehouseId: s.rolon?.warehouseId ?? null,
    rolonLocationId: s.rolon?.locationId ?? null,
    rolonPickingTypeId: s.rolon?.outPickingTypeId ?? null,
    webLocationId: s.web?.locationId ?? null,
    fullPricelistId: s.fullPricelistId ?? null,
    promoPricelistId: s.promoPricelistId ?? null,
    orderPricelistId: s.orderPricelistId ?? null,
    shippingProductSku: s.shippingProductSku ?? '',
    decoradorTagId: s.decoradorTagId ?? null,
    decoradoraPricelistId: s.decoradoraPricelistId ?? null,
    decoradoraDiscountPct: String(s.decoradoraDiscountPct ?? 5).replace('.', ','),
    directorioPricelistId: s.directorioPricelistId ?? null,
    directorioTagId: s.directorioTagId ?? null,
    internalInvoiceJournalId: s.internalInvoiceJournalId ?? null,
    homeServiceSku: s.homeServiceSku ?? 'SERVIDOM',
    homeServiceDefaultAmount: String(s.homeServiceDefaultAmount ?? 5000).replace('.', ','),
    creditValidityDays: s.creditValidityDays == null ? '' : String(s.creditValidityDays),
    returnReasons: (s.returnReasons ?? []).join('\n'),
    returnSearchDays: String(s.returnSearchDays ?? 90),
    returnWindowDays: String(s.returnWindowDays ?? 30),
    creditOdooPaymentName: s.creditOdooPaymentName ?? '',
    webWindowDays: String(s.webReturns?.windowBusinessDays ?? 30),
    webHolidays: [...(s.webReturns?.holidays ?? [])].sort(),
    webDestinations: (s.webReturns?.destinations ?? []).map((d) => ({ ...d, label: d.label ?? '' })),
  };
}

export default function SettingsView() {
  const settings = useApiData('/admin/settings');
  const options = useApiData('/admin/options');
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [newHoliday, setNewHoliday] = useState('');

  useEffect(() => { if (settings.data) setForm(toForm(settings.data)); }, [settings.data]);
  const set = (key) => (value) => { setSaved(''); setForm((f) => ({ ...f, [key]: value })); };
  const opts = options.data;
  const locationName = (id) => opts?.locations?.find((l) => l.id === id)?.complete_name ?? null;

  function addHoliday() {
    const day = newHoliday.trim();
    if (!validDay(day)) { setError('Elegí una fecha válida para el feriado'); return; }
    setError('');
    setSaved('');
    setForm((f) => ({ ...f, webHolidays: [...new Set([...f.webHolidays, day])].sort() }));
    setNewHoliday('');
  }
  const removeHoliday = (day) => { setSaved(''); setForm((f) => ({ ...f, webHolidays: f.webHolidays.filter((h) => h !== day) })); };
  const setDestinationLabel = (id, label) => {
    setSaved('');
    setForm((f) => ({ ...f, webDestinations: f.webDestinations.map((d) => (d.id === id ? { ...d, label } : d)) }));
  };

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    setSaved('');
    const homeAmount = parseMoney(form.homeServiceDefaultAmount);
    if (!homeAmount.ok) {
      setSaving(false);
      setError('El monto de la subida al domicilio es inválido');
      return;
    }
    const validity = form.creditValidityDays.trim();
    const validityDays = validity === '' ? null : Number(validity);
    if (validityDays !== null && !(Number.isInteger(validityDays) && validityDays >= 1 && validityDays <= 3650)) {
      setSaving(false);
      setError('Los días de validez del saldo tienen que ser un número entero entre 1 y 3650 (o vacío si no vence)');
      return;
    }
    const reasons = form.returnReasons.split('\n').map((r) => r.trim()).filter(Boolean);
    if (reasons.length < 1 || reasons.length > 20 || reasons.some((r) => r.length > 60)) {
      setSaving(false);
      setError('Los motivos de devolución son entre 1 y 20, de hasta 60 letras cada uno');
      return;
    }
    const decoPct = Number(form.decoradoraDiscountPct.trim().replace(',', '.'));
    if (!(form.decoradoraDiscountPct.trim() !== '' && decoPct >= 0 && decoPct < 100)) {
      setSaving(false);
      setError('El descuento de la lista Decoradora tiene que estar entre 0 y 99');
      return;
    }
    const searchDays = Number(form.returnSearchDays.trim());
    if (!(Number.isInteger(searchDays) && searchDays >= 1 && searchDays <= 1095)) {
      setSaving(false);
      setError('Los días hacia atrás para buscar compras tienen que ser un número entero entre 1 y 1095');
      return;
    }
    const windowDays = Number(form.returnWindowDays.trim());
    if (!(Number.isInteger(windowDays) && windowDays >= 1 && windowDays <= 3650)) {
      setSaving(false);
      setError('El plazo de devolución tiene que ser un número entero de días entre 1 y 3650');
      return;
    }
    const webDays = Number(form.webWindowDays.trim());
    if (!(Number.isInteger(webDays) && webDays >= 1 && webDays <= 365)) {
      setSaving(false);
      setError('El plazo de cambios web tiene que ser un número entero de días hábiles entre 1 y 365');
      return;
    }
    if (form.webDestinations.some((d) => !d.label.trim())) {
      setSaving(false);
      setError('Cada destino de cambios web necesita un nombre');
      return;
    }
    try {
      // Se manda el documento entero: el backend lo reemplaza. De cambios web van
      // solo los campos de esta pantalla; el backend conserva el resto.
      const result = await api('/admin/settings', {
        method: 'PUT',
        body: {
          rolon: { warehouseId: form.rolonWarehouseId, locationId: form.rolonLocationId, outPickingTypeId: form.rolonPickingTypeId },
          web: { locationId: form.webLocationId },
          fullPricelistId: form.fullPricelistId,
          promoPricelistId: form.promoPricelistId,
          orderPricelistId: form.orderPricelistId,
          shippingProductSku: form.shippingProductSku.trim(),
          decoradorTagId: form.decoradorTagId,
          decoradoraPricelistId: form.decoradoraPricelistId,
          decoradoraDiscountPct: decoPct,
          directorioPricelistId: form.directorioPricelistId,
          directorioTagId: form.directorioTagId,
          internalInvoiceJournalId: form.internalInvoiceJournalId,
          homeServiceSku: form.homeServiceSku.trim(),
          homeServiceDefaultAmount: homeAmount.value,
          creditValidityDays: validityDays,
          returnReasons: reasons,
          returnSearchDays: searchDays,
          returnWindowDays: windowDays,
          creditOdooPaymentName: form.creditOdooPaymentName.trim() || null,
          webReturns: {
            windowBusinessDays: webDays,
            holidays: form.webHolidays,
            destinations: form.webDestinations.map((d) => ({ ...d, label: d.label.trim() })),
          },
        },
      });
      setForm(toForm(result));
      setSaved('Ajustes guardados.');
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={styles.view}>
      <header className={styles.viewHead}><h1 className={styles.viewTitle}>Ajustes</h1></header>
      <Notice kind="error">{settings.error || options.error}</Notice>
      {(!form || !opts) && !settings.error && !options.error && <p className={styles.muted}>Cargando…</p>}
      {form && opts && (
        <form className={`${styles.card} ${styles.formCard}`} onSubmit={save}>
          <h2 className={styles.cardTitle}>Rolón</h2>
          <div className={styles.grid2}>
            <OdooSelect label="Depósito de Rolón" required options={opts.warehouses} value={form.rolonWarehouseId} onChange={set('rolonWarehouseId')} />
            <OdooSelect label="Ubicación de Rolón" required options={opts.locations} nameOf={(o) => o.complete_name} value={form.rolonLocationId} onChange={set('rolonLocationId')} />
            <div className={styles.span2}>
              <OdooSelect label="Tipo de operación de despachos (informativo)" options={opts.pickingTypes} nameOf={pickingName} value={form.rolonPickingTypeId} onChange={set('rolonPickingTypeId')} empty="Sin definir" />
              <p className={styles.hint}>Informativo: el sistema crea un pedido de Odoo por depósito y ya no arma los despachos.</p>
            </div>
          </div>

          <h2 className={styles.cardTitle}>Web</h2>
          <OdooSelect label="Ubicación del stock web" required options={opts.locations} nameOf={(o) => o.complete_name} value={form.webLocationId} onChange={set('webLocationId')} />

          <h2 className={styles.cardTitle}>Precios</h2>
          <OdooSelect label="Lista de precios full" options={opts.pricelists} value={form.fullPricelistId} onChange={set('fullPricelistId')} empty="Usar el precio de venta del producto" />
          <OdooSelect label="Lista de precios promocional" options={opts.pricelists} value={form.promoPricelistId} onChange={set('promoPricelistId')} empty="Sin lista promocional" />
          <OdooSelect label="Lista de precios para pedidos en Odoo (sin IVA)" options={opts.pricelists} value={form.orderPricelistId} onChange={set('orderPricelistId')} empty="Sin lista (precio del producto)" />
          <p className={styles.hint}>Debe ser una lista SIN IVA (ej. Lista Minorista): Odoo recibe precios sin IVA.</p>
          <p className={styles.hint}>Las listas cambian de nombre cada mes en Odoo: actualizalas acá cuando cambien.</p>

          <h2 className={styles.cardTitle}>Listas Decoradora y Directorio</h2>
          <div className={styles.grid2}>
            <OdooSelect label="Lista Decoradora en Odoo" options={opts.pricelists} value={form.decoradoraPricelistId} onChange={set('decoradoraPricelistId')} empty="Usar la de pedidos" />
            <label className="field">
              <span className="field-label">Descuento de la lista Decoradora (%) *</span>
              <input className="input num" inputMode="decimal" value={form.decoradoraDiscountPct} onChange={(e) => set('decoradoraDiscountPct')(e.target.value)} />
              <span className={styles.hint}>Sobre el precio de siempre; después se suma el descuento del medio de pago.</span>
            </label>
            <OdooSelect label="Etiqueta de decorador" options={opts.tags} value={form.decoradorTagId} onChange={set('decoradorTagId')} empty="Sin etiqueta" />
            <span />
            <OdooSelect label="Lista Directorio en Odoo" options={opts.pricelists} value={form.directorioPricelistId} onChange={set('directorioPricelistId')} empty="Usar la de pedidos" />
            <OdooSelect label="Etiqueta de Directorio" options={opts.tags} value={form.directorioTagId} onChange={set('directorioTagId')} empty="Sin etiqueta" />
            <OdooSelect label="Diario de ventas internas general (si el local no tiene el suyo)" options={opts.journals} value={form.internalInvoiceJournalId} onChange={set('internalInvoiceJournalId')} empty="No registrar ventas internas" />
          </div>
          <p className={styles.hint}>Cada lista es solo para clientes con su etiqueta en Odoo. Directorio se vende al costo + IVA, no se cobra en el momento y no se factura.</p>

          <h2 className={styles.cardTitle}>Otros</h2>
          <div className={styles.grid2}>
            <label className="field">
              <span className="field-label">SKU del producto de envío *</span>
              <input className="input" value={form.shippingProductSku} onChange={(e) => set('shippingProductSku')(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">SKU de la subida al domicilio *</span>
              <input className="input" value={form.homeServiceSku} onChange={(e) => set('homeServiceSku')(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Monto sugerido de subida al domicilio ($, con IVA) *</span>
              <input className="input num" inputMode="decimal" value={form.homeServiceDefaultAmount} onChange={(e) => set('homeServiceDefaultAmount')(e.target.value)} />
            </label>
          </div>

          <h2 className={styles.cardTitle}>Devoluciones y saldo a favor</h2>
          <div className={styles.grid2}>
            <label className="field">
              <span className="field-label">Días de validez del saldo a favor</span>
              <input className="input num" inputMode="numeric" value={form.creditValidityDays} onChange={(e) => set('creditValidityDays')(e.target.value)} />
              <span className={styles.hint}>Vacío = el saldo no vence.</span>
            </label>
            <label className="field">
              <span className="field-label">Días hacia atrás para buscar compras *</span>
              <input className="input num" inputMode="numeric" value={form.returnSearchDays} onChange={(e) => set('returnSearchDays')(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Plazo de devolución (días) *</span>
              <input className="input num" inputMode="numeric" value={form.returnWindowDays} onChange={(e) => set('returnWindowDays')(e.target.value)} />
              <span className={styles.hint}>Pasado el plazo se devuelve igual, con aviso, y cuenta como fuera de plazo en las estadísticas.</span>
            </label>
            <label className={`field ${styles.span2}`}>
              <span className="field-label">Motivos de devolución (uno por línea) *</span>
              <textarea className="input" rows={6} value={form.returnReasons} onChange={(e) => set('returnReasons')(e.target.value)} />
            </label>
            <label className={`field ${styles.span2}`}>
              <span className="field-label">Medio de Odoo si se paga todo con saldo</span>
              <input className="input" value={form.creditOdooPaymentName} onChange={(e) => set('creditOdooPaymentName')(e.target.value)} />
              <span className={styles.hint}>El nombre exacto del medio de pago (payment.method) en Odoo.</span>
            </label>
          </div>

          <h2 className={styles.cardTitle}>Cambios web</h2>
          <div className={styles.grid2}>
            <label className="field">
              <span className="field-label">Plazo de cambios web (días hábiles) *</span>
              <input className="input num" inputMode="numeric" value={form.webWindowDays} onChange={(e) => set('webWindowDays')(e.target.value)} />
              <span className={styles.hint}>Desde la fecha del pedido. No cuentan sábados, domingos ni los feriados de abajo. Fuera de plazo se marca, no se bloquea.</span>
            </label>
            <span />
            <div className={`field ${styles.span2}`}>
              <span className="field-label">Feriados</span>
              <div className={styles.rowActions}>
                <input className="input" type="date" aria-label="Fecha del feriado" value={newHoliday} onChange={(e) => setNewHoliday(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addHoliday(); } }} style={{ width: 'auto' }} />
                <button type="button" className="btn btn-secondary btn-sm" onClick={addHoliday} disabled={!newHoliday}>Agregar</button>
              </div>
              {form.webHolidays.length === 0
                ? <span className={styles.hint}>Sin feriados cargados.</span>
                : (
                  <div className={styles.kv}>
                    {form.webHolidays.map((day) => (
                      <div key={day}>
                        <span className="num">{day.split('-').reverse().join('/')}</span>
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => removeHoliday(day)} aria-label={`Quitar el feriado ${day}`}>Quitar</button>
                      </div>
                    ))}
                  </div>
                )}
            </div>
          </div>
          {form.webDestinations.length > 0 && (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead><tr><th>Destino</th><th>Nombre</th><th>Ubicación en Odoo</th></tr></thead>
                <tbody>
                  {form.webDestinations.map((d) => (
                    <tr key={d.id}>
                      <td>{d.id}</td>
                      <td><input className="input" aria-label={`Nombre del destino ${d.id}`} value={d.label} onChange={(e) => setDestinationLabel(d.id, e.target.value)} /></td>
                      <td className={styles.muted}>{d.locationId ?? 'Sin ubicación'}{locationName(d.locationId) ? ` · ${locationName(d.locationId)}` : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className={styles.hint}>Adónde vuelve el stock de un cambio web. La ubicación de cada destino no se cambia desde acá.</p>

          <div><button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Guardando…' : 'Guardar ajustes'}</button></div>
          <Notice kind="error">{error}</Notice>
          <Notice kind="success" onClose={saved ? () => setSaved('') : undefined}>{saved}</Notice>
        </form>
      )}
    </div>
  );
}
