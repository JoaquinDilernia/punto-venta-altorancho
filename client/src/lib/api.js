import { getSession, clearSession, roleForRoute } from './session.js';

export const BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000';
const API = `${BASE_URL}/api/pos`;

export async function api(path, { method = 'GET', body } = {}) {
  const role = roleForRoute();
  const token = getSession(role)?.token;
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  // Sesión vencida (12 h): volver al login. Los logins devuelven 401 con
  // PIN/contraseña mal: ahí no se recarga, para que se vea el error.
  if (res.status === 401 && token && !path.startsWith('/auth/')) {
    clearSession(role);
    window.location.reload();
  }
  if (!res.ok) throw Object.assign(new Error(data.error || `Error ${res.status}`), { status: res.status });
  return data;
}

// Descarga un archivo del backend (con la sesión): el nombre lo da el servidor.
export async function downloadFile(path, fallbackName = 'archivo') {
  const token = getSession(roleForRoute())?.token;
  const res = await fetch(`${API}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Error ${res.status}`);
  }
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Cotización del dólar blue del día: { date, rate, compra, venta, source, ... }; 503 si no hay.
export const getFxToday = () => api('/fx/today');

export const productImageUrl = (templateId) => `${API}/products/${templateId}/image`;
