// Módulo "Cambios web": lista y detalle. La lista queda montada (oculta) para
// no perder la pestaña ni la búsqueda, y se recarga al volver del detalle.
import { useState } from 'react';
import WebReturnsView from './WebReturnsView.jsx';
import WebReturnDetail from './WebReturnDetail.jsx';

export default function WebReturnsModule({ onBadgeRefresh }) {
  const [openId, setOpenId] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const back = () => { setOpenId(null); setRefreshKey((k) => k + 1); };

  return (
    <>
      <div hidden={!!openId}>
        <WebReturnsView onOpen={setOpenId} refreshKey={refreshKey} />
      </div>
      {openId && <WebReturnDetail key={openId} id={openId} onBack={back} onChanged={onBadgeRefresh} />}
    </>
  );
}
