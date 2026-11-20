// Módulo "Cambios web": lista, detalle y formulario (carga manual o edición).
// La lista queda montada (oculta) para no perder la pestaña ni la búsqueda, y
// se recarga al volver. Mientras se edita, el detalle también queda montado.
import { useState } from 'react';
import WebReturnsView from './WebReturnsView.jsx';
import WebReturnDetail from './WebReturnDetail.jsx';
import WebReturnForm from './WebReturnForm.jsx';

export default function WebReturnsModule({ onBadgeRefresh }) {
  const [openId, setOpenId] = useState(null);
  const [form, setForm] = useState(null); // { request: null } nueva, { request } edición
  const [refreshKey, setRefreshKey] = useState(0);
  const [detailKey, setDetailKey] = useState(0);
  const [notice, setNotice] = useState('');

  const back = () => { setOpenId(null); setNotice(''); setRefreshKey((k) => k + 1); };

  // Después de guardar se abre el detalle (para subir más fotos o aprobar).
  const saved = (id, message) => {
    setForm(null);
    setNotice(message);
    setRefreshKey((k) => k + 1);
    onBadgeRefresh?.();
    if (id === openId) setDetailKey((k) => k + 1);
    else setOpenId(id);
  };

  return (
    <>
      <div hidden={!!openId || !!form}>
        <WebReturnsView onOpen={(id) => { setNotice(''); setOpenId(id); }} onNew={() => setForm({ request: null })} refreshKey={refreshKey} />
      </div>
      {openId && (
        <div hidden={!!form}>
          <WebReturnDetail
            key={openId} id={openId} reloadKey={detailKey} notice={notice} onNotice={setNotice}
            onBack={back} onEdit={(request) => setForm({ request })} onChanged={onBadgeRefresh}
          />
        </div>
      )}
      {form && (
        <WebReturnForm
          key={form.request?.id ?? 'new'} request={form.request}
          onCancel={() => setForm(null)} onSaved={saved}
        />
      )}
    </>
  );
}
