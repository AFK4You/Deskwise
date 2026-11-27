import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Armchair, KeyRound, WifiOff } from 'lucide-react';
import { dayLong, localToday } from '../lib/dates';

// Office screen (/screen): today's office occupancy, authenticated with an API key
// that is entered once and kept in the screen's browser. No user login.

type Slot = 'full' | 'am' | 'pm';
type Person = { name: string; desk: string | null; slot: Slot };
type ScreenData = {
  day: string;
  holiday: string | null;
  total: number;
  rooms: { id: number; name: string; location: string | null; people: Person[] }[];
  noDesk: Person[];
};

const STORAGE_KEY = 'deskly.screenKey';
const REFRESH_MS = 30_000;

class InvalidKey extends Error {}

function loadKey(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}
function storeKey(key: string) {
  try {
    if (key) localStorage.setItem(STORAGE_KEY, key);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage unavailable: key only lives for this page load */
  }
}

async function fetchToday(key: string): Promise<ScreenData> {
  const res = await fetch('/api/screen/today', { headers: { authorization: `Bearer ${key}` }, cache: 'no-store' });
  if (res.status === 401) throw new InvalidKey();
  if (!res.ok) throw new Error(`Fehler ${res.status}`);
  return res.json();
}

function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

const time = (d: Date, seconds = false) =>
  d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) });

export function ScreenPage() {
  const [key, setKey] = useState(() => {
    // /screen?reset forgets the stored key
    if (new URLSearchParams(window.location.search).has('reset')) {
      storeKey('');
      window.history.replaceState(null, '', '/screen');
    }
    return loadKey();
  });
  const [keyError, setKeyError] = useState('');

  useEffect(() => {
    document.title = 'Deskly · Heute im Büro';
  }, []);

  if (!key) {
    return (
      <KeyForm
        error={keyError}
        onKey={(k) => {
          storeKey(k);
          setKeyError('');
          setKey(k);
        }}
      />
    );
  }
  return (
    <Board
      apiKey={key}
      onInvalidKey={() => {
        storeKey('');
        setKeyError('Der API-Key ist ungültig oder wurde gelöscht. Bitte einen neuen Key eingeben.');
        setKey('');
      }}
    />
  );
}

function KeyForm({ error, onKey }: { error: string; onKey: (key: string) => void }) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(error);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const k = value.trim();
    setBusy(true);
    setErr('');
    try {
      await fetchToday(k); // validate before storing
      onKey(k);
    } catch (e2) {
      setErr(e2 instanceof InvalidKey ? 'Dieser API-Key ist ungültig.' : 'Deskly ist gerade nicht erreichbar. Bitte später erneut versuchen.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 px-4 text-slate-100">
      <form onSubmit={submit} className="w-full max-w-md rounded-2xl bg-slate-900 p-8 shadow-2xl ring-1 ring-white/10">
        <div className="mb-6 flex items-center gap-2 text-lg font-bold">
          <img src="/favicon.svg" alt="" className="h-7 w-7" /> Deskly · Office-Screen
        </div>
        <label className="mb-2 flex items-center gap-1.5 text-sm font-medium text-slate-300">
          <KeyRound size={15} /> API-Key
        </label>
        <input
          className="w-full rounded-lg bg-slate-800 px-3 py-2.5 font-mono text-sm text-white outline-none ring-1 ring-inset ring-white/10 placeholder:text-slate-500 focus:ring-2 focus:ring-indigo-500"
          type="password"
          autoComplete="off"
          placeholder="dsk_…"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          required
          autoFocus
        />
        {err && <div className="mt-3 rounded-lg bg-rose-500/15 px-3 py-2 text-sm text-rose-200">{err}</div>}
        <button
          type="submit"
          disabled={busy}
          className="mt-4 w-full rounded-lg bg-indigo-600 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          Verbinden
        </button>
        <p className="mt-4 text-xs text-slate-400">Den Key erzeugt ein Admin unter Verwaltung → API-Keys. Er wird in diesem Browser gespeichert.</p>
      </form>
    </div>
  );
}

function Board({ apiKey, onInvalidKey }: { apiKey: string; onInvalidKey: () => void }) {
  const now = useNow();
  const day = localToday(); // part of the query key: switches to the new day at midnight
  const { data, error, dataUpdatedAt } = useQuery({
    queryKey: ['screen', apiKey, day],
    queryFn: () => fetchToday(apiKey),
    refetchInterval: REFRESH_MS,
    refetchIntervalInBackground: true,
    retry: (count, e) => !(e instanceof InvalidKey) && count < 2,
    placeholderData: (prev) => prev,
  });

  useEffect(() => {
    if (error instanceof InvalidKey) onInvalidKey();
  }, [error, onInvalidKey]);

  const offline = Boolean(error) && !(error instanceof InvalidKey);
  const empty = data && data.total === 0;

  return (
    <div className="flex min-h-screen cursor-none flex-col bg-slate-950 text-slate-100">
      <header className="flex items-end justify-between gap-6 border-b border-white/10 px-10 py-7">
        <div>
          <div className="flex items-center gap-2 text-base font-semibold text-slate-400">
            <img src="/favicon.svg" alt="" className="h-6 w-6" /> Deskly
          </div>
          <h1 className="mt-1 text-4xl font-bold tracking-tight">Heute im Büro</h1>
          {data && !empty && (
            <div className="mt-1 text-xl text-slate-400">
              {data.total} {data.total === 1 ? 'Person' : 'Personen'}
            </div>
          )}
        </div>
        <div className="text-right">
          <div className="text-6xl font-bold tabular-nums tracking-tight">{time(now)}</div>
          <div className="mt-1 text-2xl text-slate-400">{dayLong(day)}</div>
        </div>
      </header>

      <main className="flex-1 px-10 py-8">
        {!data ? (
          <div className="mt-24 text-center text-2xl text-slate-500">{offline ? 'Deskly ist nicht erreichbar …' : 'Lade …'}</div>
        ) : empty ? (
          <div className="mt-24 text-center">
            <div className="text-4xl font-semibold text-slate-300">{data.holiday ? `Feiertag: ${data.holiday}` : 'Heute ist niemand im Büro eingetragen.'}</div>
          </div>
        ) : (
          <div className="grid gap-6 [grid-template-columns:repeat(auto-fill,minmax(24rem,1fr))]">
            {data.rooms.map((room) => (
              <Group key={room.id} title={room.name} subtitle={room.location} people={room.people} />
            ))}
            {data.noDesk.length > 0 && <Group title="Ohne festen Platz" people={data.noDesk} muted />}
          </div>
        )}
      </main>

      <footer className="flex items-center justify-between px-10 pb-5 text-sm text-slate-500">
        <span className="flex items-center gap-4">
          <Legend className="bg-amber-400/20 text-amber-200" label="nur Vormittag" />
          <Legend className="bg-sky-400/20 text-sky-200" label="nur Nachmittag" />
        </span>
        {offline ? (
          <span className="flex items-center gap-1.5 text-amber-300">
            <WifiOff size={15} /> Keine Verbindung – Stand {dataUpdatedAt ? time(new Date(dataUpdatedAt)) : '–'}
          </span>
        ) : (
          dataUpdatedAt > 0 && <span>Aktualisiert {time(new Date(dataUpdatedAt), true)}</span>
        )}
      </footer>
    </div>
  );
}

function Legend({ className, label }: { className: string; label: string }) {
  return <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${className}`}>{label}</span>;
}

function Group({ title, subtitle, people, muted }: { title: string; subtitle?: string | null; people: Person[]; muted?: boolean }) {
  return (
    <section className="rounded-2xl bg-slate-900 ring-1 ring-white/10">
      <div className="flex items-baseline justify-between gap-3 border-b border-white/10 px-6 py-4">
        <h2 className={`text-2xl font-semibold ${muted ? 'text-slate-300' : ''}`}>
          {title}
          {subtitle && <span className="ml-2 text-base font-normal text-slate-500">{subtitle}</span>}
        </h2>
        <span className="text-lg text-slate-500">{people.length}</span>
      </div>
      <ul className="divide-y divide-white/5 px-3 py-2">
        {people.map((p, i) => (
          <li key={`${p.name}|${p.desk}|${i}`} className="flex items-center gap-4 px-3 py-3">
            {p.desk ? (
              <span className="flex h-11 min-w-14 items-center justify-center gap-1 rounded-lg bg-indigo-500/20 px-2 text-lg font-bold text-indigo-200">
                <Armchair size={16} className="opacity-70" />
                {p.desk}
              </span>
            ) : (
              <span className="flex h-11 min-w-14 items-center justify-center rounded-lg bg-white/5 text-lg text-slate-500">–</span>
            )}
            <span className="flex-1 truncate text-2xl font-medium">{p.name}</span>
            {p.slot === 'am' && <Legend className="bg-amber-400/20 text-amber-200" label="Vormittag" />}
            {p.slot === 'pm' && <Legend className="bg-sky-400/20 text-sky-200" label="Nachmittag" />}
          </li>
        ))}
      </ul>
    </section>
  );
}
