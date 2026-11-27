import { NavLink, Outlet } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { LogOut, CalendarDays, Repeat, Settings } from 'lucide-react';
import { api, type Me } from '../lib/api';
import { useMeta } from '../lib/queries';

export function Logo() {
  return (
    <span className="flex items-center gap-2 text-lg font-bold tracking-tight">
      <img src="/favicon.svg" alt="" className="h-7 w-7" />
      Deskly
    </span>
  );
}

export function Layout({ me }: { me: Me }) {
  const qc = useQueryClient();
  const { data: meta } = useMeta();
  const logout = async () => {
    await api('/api/auth/logout', { method: 'POST' });
    qc.clear();
    window.location.href = '/login';
  };
  const changeTeam = async (teamId: number | null) => {
    await api('/api/me', { method: 'PATCH', body: { teamId } });
    qc.invalidateQueries({ queryKey: ['me'] });
    qc.invalidateQueries({ queryKey: ['week'] });
  };
  const link = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition ${isActive ? 'bg-slate-100 text-slate-900' : 'text-slate-500 hover:text-slate-900'}`;

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/85 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-2 px-4 sm:px-6">
          <NavLink to="/" className="mr-3">
            <Logo />
          </NavLink>
          <nav className="flex items-center gap-1">
            <NavLink to="/" end className={link}>
              <CalendarDays size={16} />
              <span className="hidden sm:inline">Woche</span>
            </NavLink>
            <NavLink to="/serien" className={link}>
              <Repeat size={16} />
              <span className="hidden sm:inline">Serien</span>
            </NavLink>
            {me.role === 'admin' && (
              <NavLink to="/admin" className={link}>
                <Settings size={16} />
                <span className="hidden sm:inline">Verwaltung</span>
              </NavLink>
            )}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            <div className="hidden text-right md:block">
              <div className="text-sm font-medium leading-tight">{me.name}</div>
              <select
                className="-mr-1 cursor-pointer bg-transparent text-right text-xs text-slate-500 outline-none hover:text-slate-800"
                value={me.team_id ?? ''}
                onChange={(e) => changeTeam(e.target.value ? Number(e.target.value) : null)}
                title="Mein Team"
              >
                <option value="">Kein Team</option>
                {meta?.teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <button onClick={logout} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900" title="Abmelden">
              <LogOut size={18} />
            </button>
          </div>
        </div>
      </header>
      <Outlet />
    </div>
  );
}
