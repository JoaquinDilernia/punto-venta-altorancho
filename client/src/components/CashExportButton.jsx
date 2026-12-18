import { useState } from 'react';
import { downloadFile } from '../lib/api.js';

// Detalle de una caja por operación (una fila por cobro), para abrir en Excel.
// Lo usan admin (Cajas) y caja (Caja del día).
export default function CashExportButton({ sessionId, label = 'Descargar detalle (Excel)' }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!sessionId) return null;

  async function download() {
    setBusy(true);
    setError('');
    try {
      await downloadFile(`/cash/sessions/${sessionId}/export`, 'caja.csv');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <span>
      <button type="button" className="btn btn-secondary" disabled={busy} onClick={download}>
        {busy ? 'Descargando…' : label}
      </button>
      {error && <span role="alert" style={{ color: 'var(--removed)', marginLeft: 'var(--s-2)' }}>{error}</span>}
    </span>
  );
}
