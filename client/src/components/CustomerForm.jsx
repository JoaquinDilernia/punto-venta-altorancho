import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { AFIP_LABELS, DEFAULT_STATE_CODE_BY_LOCAL } from '../lib/labels.js';
import { Chip, Notice } from './ui.jsx';
import CreditBadge from './CreditBadge.jsx';
import styles from './CustomerForm.module.css';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const EMPTY_CUSTOMER = {
  docNumber: '', name: '', phone: '', email: '', street: '', city: '', zip: '',
  afipResponsibility: null, fromArca: false, odooPartnerId: null, tagIds: [],
  stateId: null, arcaStateId: null,
};

// Responsable inscripto o monotributista con CUIT: Factura A (igual que el backend).
export const isFacturaA = (c) => String(c?.docNumber ?? '').replace(/\D/g, '').length === 11
  && ['responsable_inscripto', 'monotributo'].includes(c?.afipResponsibility);

// Provincias de Odoo: se piden una vez por sesión.
let statesPromise = null;
function loadStates() {
  statesPromise ??= api('/customers/states').then((r) => r.states ?? []).catch((err) => { statesPromise = null; throw err; });
  return statesPromise;
}

// Mismos mensajes que el backend (validateCustomer).
export function customerErrors(c) {
  const errors = [];
  if (!c.name.trim()) errors.push('Falta el nombre del cliente');
  if (!c.docNumber.replace(/\D/g, '')) errors.push('Falta el DNI/CUIT del cliente');
  const phone = c.phone.replace(/\D/g, '');
  if (!phone) errors.push('Falta el teléfono del cliente');
  else if (phone.length < 8) errors.push('Teléfono inválido: tiene que tener al menos 8 números');
  const email = c.email.trim();
  if (!email) errors.push('Falta el email del cliente');
  else if (!EMAIL_PATTERN.test(email)) errors.push('Email inválido');
  if (!c.stateId) errors.push('Falta la provincia del cliente');
  return errors;
}

// Cliente del pedido: busca por DNI/CUIT en Odoo y ARCA y completa lo que
// encuentra; si no hay nada, se carga a mano.
// `prefillDoc`: documento a precargar (y buscar) si el campo está vacío, p. ej.
// el de la compra que vuelve. `showCredit`: saldo a favor debajo del documento.
// `afterDoc`: contenido extra debajo del documento (p. ej. cambio de titular).
// `footer`: acciones al pie de la tarjeta (p. ej. Guardar cliente).
// `decoradorTagId` / `directorioTagId`: etiquetas de Odoo que habilitan las
// listas Decoradora y Directorio; si el cliente las tiene se ven como chip.
// `localId`: local de la venta; si el cliente no tiene provincia se precarga
// la del local (DEFAULT_STATE_CODE_BY_LOCAL).
export default function CustomerForm({ value, onChange, decoradorTagId, directorioTagId, localId = null, prefillDoc = '', showCredit = false, afterDoc = null, footer = null }) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState({ kind: 'info', text: '' });
  const [states, setStates] = useState([]);
  const [statesError, setStatesError] = useState('');
  const prefilled = useRef('');

  useEffect(() => {
    let alive = true;
    loadStates().then((s) => { if (alive) setStates(s); }).catch((err) => { if (alive) setStatesError(err.message); });
    return () => { alive = false; };
  }, []);

  const defaultStateId = states.find((s) => s.code === DEFAULT_STATE_CODE_BY_LOCAL[localId])?.id ?? null;
  // Sin provincia → la del local (también después de vaciar el cliente).
  useEffect(() => {
    if (!value.stateId && defaultStateId) onChange({ stateId: defaultStateId });
  }, [value.stateId, defaultStateId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const doc = String(prefillDoc ?? '').replace(/\D/g, '');
    if (doc.length < 7 || prefilled.current === doc || value.docNumber.replace(/\D/g, '')) return;
    prefilled.current = doc;
    onChange({ docNumber: doc, odooPartnerId: null, tagIds: [], fromArca: false, afipResponsibility: null, arcaStateId: null });
    lookup(doc);
  }, [prefillDoc]); // solo cuando cambia el documento a precargar

  const set = (key) => (e) => onChange({ [key]: e.target.value });

  // Cambiar el documento invalida lo que vino de la búsqueda anterior.
  function setDoc(e) {
    onChange({ docNumber: e.target.value, odooPartnerId: null, tagIds: [], fromArca: false, afipResponsibility: null, arcaStateId: null });
    setNotice({ kind: 'info', text: '' });
  }

  async function lookup(doc) {
    const digits = (typeof doc === 'string' ? doc : value.docNumber).replace(/\D/g, '');
    if (digits.length < 7) {
      setNotice({ kind: 'error', text: 'Ingresá al menos 7 números del DNI o CUIT' });
      return;
    }
    setBusy(true);
    setNotice({ kind: 'info', text: '' });
    try {
      const { odoo, arca, arcaError } = await api(`/customers/lookup?doc=${encodeURIComponent(digits)}`);
      // Solo los campos que trajo la búsqueda, sobre el valor más reciente:
      // lo que se escribió mientras esperaba no se pisa.
      onChange((latest) => {
        let fields = {};
        if (arca) {
          fields = {
            name: arca.name, street: arca.street, city: arca.city, zip: arca.zip,
            afipResponsibility: arca.afipResponsibility, fromArca: true,
          };
        }
        if (odoo) {
          fields = {
            ...fields,
            email: latest.email || odoo.email || '',
            phone: latest.phone || odoo.phone || '',
            odooPartnerId: odoo.id,
            tagIds: odoo.tagIds ?? [],
          };
          if (!arca) {
            fields = {
              ...fields, name: odoo.name, street: odoo.street ?? '', city: odoo.city ?? '', zip: odoo.zip ?? '',
              afipResponsibility: odoo.afipResponsibility ?? null,
            };
          }
        }
        // Provincia: la de ARCA, si no la que tenía en Odoo, si no la que ya estaba (la del local).
        fields.arcaStateId = arca?.stateId ?? null;
        fields.stateId = arca?.stateId || odoo?.stateId || latest.stateId || null;
        return fields;
      });
      if (arcaError) setNotice({ kind: 'info', text: `ARCA no respondió (${arcaError}). Podés seguir cargando los datos a mano.` });
      else if (!odoo && !arca) setNotice({ kind: 'info', text: 'No encontramos al cliente: cargá los datos a mano.' });
    } catch (err) {
      setNotice({ kind: 'error', text: err.message });
    } finally {
      setBusy(false);
    }
  }

  // Factura A con provincia de ARCA: queda fija.
  const stateLocked = Boolean(value.arcaStateId) && isFacturaA(value);
  const tagIds = value.tagIds.map(Number);
  const isDecorador = decoradorTagId != null && tagIds.includes(Number(decoradorTagId));
  const isDirectorio = directorioTagId != null && tagIds.includes(Number(directorioTagId));

  return (
    <fieldset className={styles.form}>
      <legend className={styles.title}>Cliente</legend>
      <div className={styles.docRow}>
        <label className="field">
          <span className="field-label">DNI / CUIT</span>
          <input
            className="input num"
            inputMode="numeric"
            autoComplete="off"
            value={value.docNumber}
            onChange={setDoc}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); lookup(); } }}
          />
        </label>
        <button type="button" className="btn btn-secondary" onClick={() => lookup()} disabled={busy}>{busy ? 'Buscando…' : 'Buscar'}</button>
      </div>
      {showCredit && <div className={styles.facts}><CreditBadge doc={value.docNumber} /></div>}
      {afterDoc}
      <Notice kind={notice.kind}>{notice.text}</Notice>

      {(isDecorador || isDirectorio || value.afipResponsibility) && (
        <div className={styles.facts}>
          {isDecorador && <Chip tone="sent">Decorador/Arquitecto · lista Decoradora</Chip>}
          {isDirectorio && <Chip tone="sent">Directorio · lista Directorio</Chip>}
          {value.afipResponsibility && (
            <p className={styles.fact}>
              <span className="field-label">Condición de IVA ({value.fromArca ? 'según ARCA' : 'según Odoo'})</span>
              <span>{AFIP_LABELS[value.afipResponsibility] ?? value.afipResponsibility}</span>
            </p>
          )}
        </div>
      )}

      <div className={styles.grid}>
        <label className={`field ${styles.wide}`}>
          <span className="field-label">Nombre o razón social</span>
          <input className="input" autoComplete="off" value={value.name} onChange={set('name')} />
        </label>
        <label className="field">
          <span className="field-label">Teléfono</span>
          <input className="input" type="tel" inputMode="tel" autoComplete="off" value={value.phone} onChange={set('phone')} />
        </label>
        <label className="field">
          <span className="field-label">Email</span>
          <input className="input" type="email" inputMode="email" autoCapitalize="off" autoComplete="off" value={value.email} onChange={set('email')} />
        </label>
        <label className={`field ${styles.wide}`}>
          <span className="field-label">Domicilio</span>
          <input className="input" autoComplete="off" value={value.street} onChange={set('street')} />
        </label>
        <label className="field">
          <span className="field-label">Localidad</span>
          <input className="input" autoComplete="off" value={value.city} onChange={set('city')} />
        </label>
        <label className="field">
          <span className="field-label">Código postal</span>
          <input className="input" autoComplete="off" value={value.zip} onChange={set('zip')} />
        </label>
        <label className="field">
          <span className="field-label">Provincia{stateLocked ? ' (según ARCA, Factura A)' : ''}</span>
          <select
            className="select"
            value={value.stateId ?? ''}
            disabled={stateLocked}
            onChange={(e) => onChange({ stateId: Number(e.target.value) || null })}
          >
            <option value="">{statesError ? 'No se pudieron cargar las provincias' : states.length ? 'Elegí la provincia' : 'Cargando…'}</option>
            {states.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
      </div>
      {footer && <div className={styles.footer}>{footer}</div>}
    </fieldset>
  );
}
