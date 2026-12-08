import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Armchair, KeyRound, WifiOff } from 'lucide-react';
import { dayLong, localToday } from '../lib/dates';
import { Avatar } from '../components/ui';

// Office screen (/screen): today's office occupancy, authenticated with an API key
// that is entered once and kept in the screen's browser. No user login.

type Slot = 'full' | 'am' | 'pm';
type Place = { slot: Slot; room: string | null; desk: string | null };
type Person = { id: number; name: string; photo: string | null; slot: Slot; places: Place[] };
type ScreenData = { day: string; holiday: string | null; total: number; people: Person[] };

const STORAGE_KEY = 'deskwise.screenKey';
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

/**
 * Profile photos need the API key as a header, so they are fetched and shown as blob: URLs.
 * Kept per "id|version" – a new photo version is fetched once, old ones are released.
 */
function usePhotos(apiKey: string, people: Person[]) {
  const [urls, setUrls] = useState<Map<string, string>>(new Map());
  const wanted = people.filter((p) => p.photo).map((p) => `${p.id}|${p.photo}`);
  const sig = wanted.join(',');
  useEffect(() => {
    let cancelled = false;
    const need = sig ? sig.split(',') : [];
    (async () => {
      const next = new Map<string, string>();
      for (const k of need) {
        const have = urls.get(k);
        if (have) {
          next.set(k, have);
          continue;
        }
        try {
          const res = await fetch(`/api/screen/photos/${k.split('|')[0]}`, { headers: { authorization: `Bearer ${apiKey}` } });
          if (res.ok) next.set(k, URL.createObjectURL(await res.blob()));
        } catch {
          /* offline: initials for now */
        }
      }
      if (cancelled) return;
      for (const [k, u] of urls) if (!next.has(k)) URL.revokeObjectURL(u);
      setUrls(next);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, apiKey]);
  return (p: Person) => (p.photo ? (urls.get(`${p.id}|${p.photo}`) ?? null) : null);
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
    document.title = 'Deskwise · Heute im Büro';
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
      setErr(e2 instanceof InvalidKey ? 'Dieser API-Key ist ungültig.' : 'Deskwise ist gerade nicht erreichbar. Bitte später erneut versuchen.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 px-4 text-slate-100">
      <form onSubmit={submit} className="w-full max-w-md rounded-2xl bg-slate-900 p-8 shadow-2xl ring-1 ring-white/10">
        <div className="mb-6 flex items-center gap-2 text-lg font-bold">
          <img src="/favicon.svg" alt="" className="h-7 w-7" /> Deskwise · Office-Screen
        </div>
        <label className="mb-2 flex items-center gap-1.5 text-sm font-medium text-slate-300">
          <KeyRound size={15} /> API-Key
        </label>
        <input
          className="w-full rounded-lg bg-slate-800 px-3 py-2.5 font-mono text-sm text-white outline-none ring-1 ring-inset ring-white/10 placeholder:text-slate-500 focus:ring-2 focus:ring-indigo-500"
          type="password"
          autoComplete="off"
          placeholder="dwk_…"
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
  const people = data?.people ?? [];
  const photoOf = usePhotos(apiKey, people);

  // Auto-fit for the portrait screen: start large and step down (smaller type, then two
  // columns) until the list fits without scrolling. Restart when the list changes.
  const mainRef = useRef<HTMLElement>(null);
  const [level, setLevel] = useState(0);
  const signature = people.map((p) => `${p.name}${p.places.length}`).join('|');
  useLayoutEffect(() => setLevel(0), [signature]);
  useLayoutEffect(() => {
    const el = mainRef.current;
    if (el && el.scrollHeight > el.clientHeight + 1 && level < LEVELS.length - 1) setLevel(level + 1);
  });
  const L = LEVELS[level];

  // Group by first letter of the name
  const groups: [string, Person[]][] = [];
  for (const p of people) {
    const letter = p.name.charAt(0).toLocaleUpperCase('de');
    const last = groups[groups.length - 1];
    if (last && last[0] === letter) last[1].push(p);
    else groups.push([letter, [p]]);
  }

  return (
    <div className="flex h-screen cursor-none flex-col overflow-hidden bg-slate-950 text-slate-100">
      <header className="border-b border-white/10 px-12 pb-8 pt-12">
        <div className="flex items-center gap-2 text-xl font-semibold text-slate-400">
          <img src="/favicon.svg" alt="" className="h-7 w-7" /> Deskwise
        </div>
        <div className="mt-6 text-[9rem] font-bold leading-none tabular-nums tracking-tight">{time(now)}</div>
        <div className="mt-3 text-4xl text-slate-300">{dayLong(day)}</div>
        <div className="mt-10 flex items-baseline justify-between gap-4">
          <h1 className="text-5xl font-bold tracking-tight">Heute im Büro</h1>
          {data && people.length > 0 && (
            <span className="text-3xl text-slate-400">
              {people.length} {people.length === 1 ? 'Person' : 'Personen'}
            </span>
          )}
        </div>
      </header>

      <main ref={mainRef} className="min-h-0 flex-1 overflow-hidden px-12 py-6">
        {!data ? (
          <div className="mt-24 text-center text-3xl text-slate-500">{offline ? 'Deskwise ist nicht erreichbar …' : 'Lade …'}</div>
        ) : people.length === 0 ? (
          <div className="mt-32 text-center text-4xl font-semibold leading-snug text-slate-300">
            {data.holiday ? `Feiertag: ${data.holiday}` : 'Heute ist niemand im Büro eingetragen.'}
          </div>
        ) : (
          <ul className={L.cols === 2 ? 'columns-2 gap-10' : ''}>
            {groups.flatMap(([letter, list]) =>
              list.map((p, i) => <PersonRow key={`${p.id}`} person={p} photo={photoOf(p)} letter={i === 0 ? letter : ''} level={L} />),
            )}
          </ul>
        )}
      </main>

      <footer className="flex items-center justify-between px-12 pb-8 text-lg text-slate-500">
        <span className="flex items-center gap-4">
          <Tag slot="am" /> <Tag slot="pm" />
        </span>
        {offline ? (
          <span className="flex items-center gap-1.5 text-amber-300">
            <WifiOff size={18} /> Keine Verbindung – Stand {dataUpdatedAt ? time(new Date(dataUpdatedAt)) : '–'}
          </span>
        ) : (
          dataUpdatedAt > 0 && <span>Aktualisiert {time(new Date(dataUpdatedAt), true)}</span>
        )}
      </footer>
    </div>
  );
}

function Tag({ slot, small }: { slot: 'am' | 'pm'; small?: boolean }) {
  const cls = slot === 'am' ? 'bg-amber-400/20 text-amber-200' : 'bg-sky-400/20 text-sky-200';
  return (
    <span className={`whitespace-nowrap rounded-md font-semibold ${small ? 'px-1.5 py-0.5 text-sm' : 'px-2 py-0.5 text-base'} ${cls}`}>
      {slot === 'am' ? 'Vormittag' : 'Nachmittag'}
    </span>
  );
}

const LEVELS = [
  { cols: 1, name: 'text-4xl', row: 'py-4', chip: 'text-2xl px-3 py-1.5', icon: 20, letter: 'w-12 text-3xl', tagSmall: false, avatar: 'h-16 w-16 text-2xl' },
  { cols: 1, name: 'text-3xl', row: 'py-3', chip: 'text-xl px-2.5 py-1', icon: 18, letter: 'w-10 text-2xl', tagSmall: false, avatar: 'h-12 w-12 text-lg' },
  { cols: 1, name: 'text-2xl', row: 'py-2', chip: 'text-lg px-2 py-1', icon: 16, letter: 'w-9 text-xl', tagSmall: true, avatar: 'h-10 w-10 text-base' },
  { cols: 2, name: 'text-2xl', row: 'py-2', chip: 'text-base px-2 py-0.5', icon: 15, letter: 'w-8 text-xl', tagSmall: true, avatar: 'h-10 w-10 text-base' },
  { cols: 2, name: 'text-xl', row: 'py-1.5', chip: 'text-sm px-1.5 py-0.5', icon: 14, letter: 'w-7 text-lg', tagSmall: true, avatar: 'h-8 w-8 text-sm' },
  { cols: 2, name: 'text-lg', row: 'py-1', chip: 'text-xs px-1.5 py-0.5', icon: 12, letter: 'w-6 text-base', tagSmall: true, avatar: 'h-7 w-7 text-xs' },
] as const;

function PersonRow({ person, photo, letter, level: L }: { person: Person; photo: string | null; letter: string; level: (typeof LEVELS)[number] }) {
  return (
    <li className={`flex break-inside-avoid items-center gap-3 border-b border-white/5 ${L.row}`}>
      <span className={`shrink-0 font-bold text-indigo-400 ${L.letter}`}>{letter}</span>
      <Avatar user={person} src={photo} className={`${L.avatar} !bg-white/10 !text-slate-200`} />
      <span className={`min-w-0 flex-1 truncate font-medium ${L.name}`}>{person.name}</span>
      <span className="flex shrink-0 flex-col items-end gap-1">
        {person.places.map((pl, i) => (
          <span key={i} className="flex items-center gap-2">
            {pl.slot !== 'full' && <Tag slot={pl.slot} small={L.tagSmall} />}
            <span
              className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg font-semibold ${L.chip} ${
                pl.desk ? 'bg-indigo-500/20 text-indigo-200' : 'bg-white/5 text-slate-400'
              }`}
            >
              {pl.desk ? (
                <>
                  <Armchair size={L.icon} className="opacity-70" />
                  {pl.room} · {pl.desk}
                </>
              ) : (
                'ohne Platz'
              )}
            </span>
          </span>
        ))}
      </span>
    </li>
  );
}
