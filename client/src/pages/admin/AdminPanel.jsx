import { useEffect, useState } from 'react';
import { getSession } from '../../lib/session.js';
import SidebarShell from '../../components/SidebarShell.jsx';
import AdminStatsView from './AdminStatsView.jsx';
import AdminHistoryView from './AdminHistoryView.jsx';
import CashSessionsView from './CashSessionsView.jsx';
import PromotionsView from './PromotionsView.jsx';
import PaymentMethodsView from './PaymentMethodsView.jsx';
import UsersView from './UsersView.jsx';
import LocalesView from './LocalesView.jsx';
import SettingsView from './SettingsView.jsx';
import CreditsView from './CreditsView.jsx';
import WebReturnsView from './WebReturnsView.jsx';
import { fetchPendingCount } from '../../lib/webReturns.js';

const ITEMS = [
  { value: 'cambios-web', label: 'Cambios web' },
  { value: 'estadisticas', label: 'Estadísticas' },
  { value: 'historial', label: 'Historial' },
  { value: 'cajas', label: 'Cajas' },
  { value: 'promociones', label: 'Promociones' },
  { value: 'medios', label: 'Medios de pago' },
  { value: 'usuarios', label: 'Usuarios' },
  { value: 'saldos', label: 'Saldos a favor' },
  { value: 'locales', label: 'Locales' },
  { value: 'ajustes', label: 'Ajustes' },
];

const VIEWS = {
  'cambios-web': WebReturnsView,
  estadisticas: AdminStatsView,
  historial: AdminHistoryView,
  cajas: CashSessionsView,
  promociones: PromotionsView,
  medios: PaymentMethodsView,
  usuarios: UsersView,
  saldos: CreditsView,
  locales: LocalesView,
  ajustes: SettingsView,
};

export default function AdminPanel() {
  const user = getSession('admin')?.user;
  const [view, setView] = useState('estadisticas');
  const View = VIEWS[view];
  const [pending, setPending] = useState(0);

  // Solicitudes web por aprobar: se consulta al abrir y cada 60 s. Si falla, queda en 0.
  useEffect(() => {
    let alive = true;
    const tick = () => fetchPendingCount().then((n) => { if (alive) setPending(n); }).catch(() => { if (alive) setPending(0); });
    tick();
    const timer = setInterval(tick, 60000);
    return () => { alive = false; clearInterval(timer); };
  }, []);
  const items = ITEMS.map((i) => (i.value === 'cambios-web' ? { ...i, badge: pending } : i));
  return (
    <SidebarShell panel="admin" userName={user?.name} items={items} active={view} onSelect={setView}>
      <View key={view} />
    </SidebarShell>
  );
}
