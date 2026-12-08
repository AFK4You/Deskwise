import { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { LogOut, CalendarDays, Repeat, Settings, Sun, Moon, Monitor } from 'lucide-react';
import { useTheme, type Theme } from '../lib/theme';
import { api, type Me } from '../lib/api';
import { useDeskLabels, useMeta } from '../lib/queries';
import { ProfileDialog } from './ProfileDialog';
import { Avatar } from './ui';

export function Logo() {
  return (
    <span className="flex items-center gap-2 text-lg font-bold tracking-tight">
      <img src="/favicon.svg" alt="" className="h-7 w-7" />
      Deskwise
    </span>
  );
}

export function Layout({ me }: { me: Me }) {
  const qc = useQueryClient();
  const { data: meta } = useMeta();
  const desks = useDeskLabels();
  const [profileOpen, setProfileOpen] = useState(false);
  const [theme, setTheme] = useTheme();
  const THEMES: Record<Theme, { next: Theme; label: string; icon: React.ReactNode }> = {
    system: { next: 'light', label: 'Design: wie System', icon: <Monitor size={18} /> },
    light: { next: 'dark', label: 'Design: hell', icon: <Sun size={18} /> },
    dark: { next: 'system', label: 'Design: dunkel', icon: <Moon size={18} /> },
  };
  const logout = async () => {
    await api('/api/auth/logout', { method: 'POST' });
    qc.clear();
    window.location.href = '/login';
  };
  const teamName = meta?.teams.find((t) => t.id === me.team_id)?.name;
  const defaultDesk = me.default_desk_id ? desks.get(me.default_desk_id) : undefined;
  const link = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition ${isActive ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100' : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'}`;

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/85 dark:bg-slate-900/85 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-2 px-4 sm:px-6">
          <NavLink to="/" className="mr-3">
            <Logo />
          </NavLink>
          <nav className="flex items-center gap-1">
            <NavLink to="/" end className={link}>
              <CalendarDays size={16} />
              <span className="hidden sm:inline">Woche</span>
            </NavLink>
            {me.planning && (
              <NavLink to="/serien" className={link}>
                <Repeat size={16} />
                <span className="hidden sm:inline">Serien</span>
              </NavLink>
            )}
            {me.role === 'admin' && (
              <NavLink to="/admin" className={link}>
                <Settings size={16} />
                <span className="hidden sm:inline">Verwaltung</span>
              </NavLink>
            )}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            <button
              onClick={() => setProfileOpen(true)}
              className="flex items-center gap-2 rounded-lg px-2 py-1 text-right text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white"
              title="Mein Profil: Team & Stammplatz"
            >
              <span className="hidden md:block">
                <span className="block text-sm font-medium leading-tight text-slate-900 dark:text-slate-100">{me.name}</span>
                <span className="block text-xs">
                  {teamName ?? 'Kein Team'}
                  {defaultDesk && ` · ${defaultDesk.room} · ${defaultDesk.desk}`}
                </span>
              </span>
              <Avatar user={me} className="h-8 w-8 text-xs" />
            </button>
            <button
              onClick={() => setTheme(THEMES[theme].next)}
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
              title={`${THEMES[theme].label} – klicken zum Wechseln`}
              aria-label={THEMES[theme].label}
            >
              {THEMES[theme].icon}
            </button>
            <button onClick={logout} className="rounded-lg p-2 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white" title="Abmelden">
              <LogOut size={18} />
            </button>
          </div>
        </div>
      </header>
      <Outlet />
      {profileOpen && <ProfileDialog me={me} onClose={() => setProfileOpen(false)} />}
    </div>
  );
}
