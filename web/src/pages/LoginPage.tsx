import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { Button, inputCls } from '../components/ui';
import { Logo } from '../components/Layout';

const ERRORS: Record<string, string> = {
  state: 'Die Anmeldung ist abgelaufen. Bitte erneut versuchen.',
  callback: 'Die Anmeldung beim Identitätsanbieter ist fehlgeschlagen.',
  email: 'Dein Konto liefert keine E-Mail-Adresse.',
  domain: 'Deine E-Mail-Domain ist nicht zugelassen.',
  unknown_user: 'Dein Konto ist hier nicht freigeschaltet. Bitte wende dich an die Administration.',
  inactive: 'Dein Konto ist deaktiviert.',
  config: 'Die Anmeldung mit Microsoft ist nicht richtig eingerichtet. Bitte wende dich an die Administration.',
};

export function LoginPage() {
  const [params] = useSearchParams();
  const { data: cfg } = useQuery({
    queryKey: ['config'],
    queryFn: () => api<{ localAuth: boolean; localAdminsOnly?: boolean; oidc: { label: string } | null }>('/api/config'),
  });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(ERRORS[params.get('error') ?? ''] ?? '');
  const [busy, setBusy] = useState(false);
  const [showLocal, setShowLocal] = useState(false);
  const qc = useQueryClient();
  const navigate = useNavigate();

  const login = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/api/auth/login', { method: 'POST', body: { email, password } });
      await qc.invalidateQueries({ queryKey: ['me'] });
      navigate('/');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 px-4">
      <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 p-7 shadow-2xl">
        <div className="mb-6 flex justify-center">
          <Logo />
        </div>
        <h1 className="mb-1 text-center text-lg font-semibold">Willkommen zurück</h1>
        <p className="mb-6 text-center text-sm text-slate-500 dark:text-slate-400">Plane, wo du diese Woche arbeitest.</p>

        {error && <div className="mb-4 rounded-lg bg-rose-50 dark:bg-rose-500/15 px-3 py-2 text-sm text-rose-700 dark:text-rose-300">{error}</div>}

        {cfg?.oidc && (
          <a
            href="/api/auth/oidc/start"
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-3 py-2.5 text-sm font-medium text-white hover:bg-slate-800 dark:bg-slate-800 dark:ring-1 dark:ring-slate-600 dark:hover:bg-slate-700"
          >
            <svg width="16" height="16" viewBox="0 0 21 21" aria-hidden>
              <rect x="1" y="1" width="9" height="9" fill="#f25022" />
              <rect x="11" y="1" width="9" height="9" fill="#7fba00" />
              <rect x="1" y="11" width="9" height="9" fill="#00a4ef" />
              <rect x="11" y="11" width="9" height="9" fill="#ffb900" />
            </svg>
            {cfg.oidc.label}
          </a>
        )}

        {cfg?.oidc && cfg.localAuth && !cfg.localAdminsOnly && (
          <div className="my-5 flex items-center gap-3 text-xs text-slate-400 dark:text-slate-500">
            <div className="h-px flex-1 bg-slate-200 dark:bg-slate-700" /> oder <div className="h-px flex-1 bg-slate-200 dark:bg-slate-700" />
          </div>
        )}

        {cfg?.localAdminsOnly && !showLocal && (
          <button type="button" onClick={() => setShowLocal(true)} className="mt-6 w-full text-center text-xs text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300">
            Notfallzugang für Administratoren
          </button>
        )}
        {cfg?.localAdminsOnly && showLocal && <p className="mb-3 mt-6 text-center text-xs text-slate-500 dark:text-slate-400">Notfallzugang – nur für Administratoren</p>}

        {cfg?.localAuth && (!cfg.localAdminsOnly || showLocal) && (
          <form onSubmit={login} className="space-y-3">
            <input className={inputCls} type="email" autoComplete="username" placeholder="E-Mail" value={email} onChange={(e) => setEmail(e.target.value)} required />
            <input
              className={inputCls}
              type="password"
              autoComplete="current-password"
              placeholder="Passwort"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            <Button type="submit" className="w-full !py-2.5" disabled={busy}>
              Anmelden
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
