import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus, Trash2, Pencil, Wand2, KeyRound, Monitor } from 'lucide-react';
import { api, type Me } from '../lib/api';
import { useDeskLabels, useMeta } from '../lib/queries';
import { DeskSelect } from '../components/DeskSelect';
import { dateTime, dayLong } from '../lib/dates';
import { Avatar, Button, CopyField, Modal, Select, Toast, inputCls } from '../components/ui';
import { Field, card, useAdminMutation } from './admin/shared';
import { M365Tab } from './admin/M365Tab';
import { RetentionTab } from './admin/RetentionTab';
import { SeriesTab } from './admin/SeriesTab';

type AdminUser = {
  id: number;
  email: string;
  name: string;
  photo: string | null;
  team_id: number | null;
  default_desk_id: number | null;
  role: 'user' | 'admin';
  planning: boolean;
  active: boolean;
  deactivated_at: string | null;
  has_password: boolean;
  has_sso: boolean;
  scim: boolean;
};

const TABS = [
  ['users', 'Benutzer'],
  ['teams', 'Teams'],
  ['rooms', 'Räume & Plätze'],
  ['holidays', 'Feiertage'],
  ['series', 'Serien'],
  ['apikeys', 'API-Keys'],
  ['retention', 'Datenschutz'],
  ['m365', 'Microsoft 365'],
] as const;

export function AdminPage({ me }: { me: Me }) {
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('users');
  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
      <h1 className="mb-4 text-xl font-semibold">Verwaltung</h1>
      <div className="mb-5 flex gap-1 overflow-x-auto rounded-xl bg-slate-100 dark:bg-slate-800 p-1 text-sm font-medium">
        {TABS.map(([k, label]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={`whitespace-nowrap rounded-lg px-3 py-1.5 transition ${tab === k ? 'bg-white dark:bg-slate-900 shadow-sm' : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100'}`}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'users' && <UsersTab me={me} />}
      {tab === 'teams' && <TeamsTab />}
      {tab === 'rooms' && <RoomsTab />}
      {tab === 'holidays' && <HolidaysTab />}
      {tab === 'series' && <SeriesTab />}
      {tab === 'apikeys' && <ApiKeysTab />}
      {tab === 'm365' && <M365Tab />}
      {tab === 'retention' && <RetentionTab />}
    </div>
  );
}

function UsersTab({ me }: { me: Me }) {
  const { data: meta } = useMeta();
  const deskLabels = useDeskLabels();
  const { data: users } = useQuery({ queryKey: ['admin', 'users'], queryFn: () => api<AdminUser[]>('/api/admin/users') });
  const mut = useAdminMutation();
  const [edit, setEdit] = useState<Partial<AdminUser> & { password?: string } | null>(null);
  const [filter, setFilter] = useState('');

  const saveUser = () => {
    if (!edit) return;
    const body = {
      email: edit.email,
      name: edit.name,
      teamId: edit.team_id ?? null,
      defaultDeskId: edit.default_desk_id ?? null,
      role: edit.role ?? 'user',
      planning: edit.planning ?? true,
      active: edit.active,
      ...(edit.password ? { password: edit.password } : {}),
    };
    mut.mutate(edit.id ? { path: `/api/admin/users/${edit.id}`, method: 'PATCH', body } : { path: '/api/admin/users', method: 'POST', body }, {
      onSuccess: () => setEdit(null),
    });
  };

  const shown = (users ?? []).filter((u) => `${u.name} ${u.email}`.toLowerCase().includes(filter.toLowerCase()));

  return (
    <>
      <div className="mb-3 flex gap-2">
        <input className={inputCls} placeholder="Suchen…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <Button onClick={() => setEdit({ role: 'user', active: true, planning: true })}>
          <Plus size={16} /> Benutzer
        </Button>
      </div>
      <div className={`${card} divide-y divide-slate-100 dark:divide-slate-800`}>
        {shown.map((u) => (
          <div key={u.id} className={`flex items-center gap-3 px-4 py-2.5 ${u.active ? '' : 'opacity-50'}`}>
            <Avatar user={u} className="h-9 w-9 text-xs" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">
                {u.name}
                {u.role === 'admin' && <span className="ml-2 rounded bg-indigo-50 dark:bg-indigo-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">Admin</span>}
                {!u.planning && <span className="ml-2 rounded bg-amber-50 dark:bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">nur Verwaltung</span>}
                {!u.active && <span className="ml-2 rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">inaktiv</span>}
              </div>
              <div className="truncate text-xs text-slate-500 dark:text-slate-400">
                {u.email}
                {u.scim && ' · Entra (SCIM)'}
                {u.has_sso && ' · SSO'}
                {u.has_password && ' · Passwort'}
                {u.default_desk_id && deskLabels.get(u.default_desk_id) && ` · Stammplatz ${deskLabels.get(u.default_desk_id)!.room} · ${deskLabels.get(u.default_desk_id)!.desk}`}
              </div>
            </div>
            <div className="hidden w-36 truncate text-sm text-slate-500 dark:text-slate-400 sm:block">{meta?.teams.find((t) => t.id === u.team_id)?.name ?? '—'}</div>
            <Button variant="ghost" onClick={() => setEdit({ ...u })}>
              <Pencil size={15} />
            </Button>
            {!u.active && (
              <Button
                variant="danger"
                title={`Endgültig löschen (inaktiv seit ${u.deactivated_at ? dateTime(u.deactivated_at) : '–'})`}
                onClick={() =>
                  confirm(`${u.name} mit allen Buchungen endgültig löschen? Das lässt sich nicht rückgängig machen.`) &&
                  mut.mutate({ path: `/api/admin/users/${u.id}`, method: 'DELETE' })
                }
              >
                <Trash2 size={15} />
              </Button>
            )}
          </div>
        ))}
      </div>
      {mut.error && !edit && <Toast kind="error" message={mut.error} onDone={mut.clearError} />}
      {edit && (
        <Modal
          title={edit.id ? 'Benutzer bearbeiten' : 'Neuer Benutzer'}
          onClose={() => {
            setEdit(null);
            mut.clearError();
          }}
          footer={
            <>
              <Button variant="ghost" onClick={() => setEdit(null)}>
                Abbrechen
              </Button>
              <Button onClick={saveUser} disabled={mut.isPending}>
                Speichern
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            {mut.error && <div className="rounded-lg bg-rose-50 dark:bg-rose-500/15 px-3 py-2 text-sm text-rose-700 dark:text-rose-300">{mut.error}</div>}
            <Field label="Name">
              <input className={inputCls} value={edit.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            </Field>
            <Field label="E-Mail">
              <input className={inputCls} type="email" value={edit.email ?? ''} onChange={(e) => setEdit({ ...edit, email: e.target.value })} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Team">
                <Select value={edit.team_id ?? ''} onChange={(e) => setEdit({ ...edit, team_id: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">—</option>
                  {meta?.teams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Rolle">
                <Select value={edit.role} disabled={edit.id === me.id || edit.scim} onChange={(e) => setEdit({ ...edit, role: e.target.value as 'user' | 'admin' })}>
                  <option value="user">Benutzer</option>
                  <option value="admin">Administrator</option>
                </Select>
              </Field>
            </div>
            {edit.scim && (
              <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-xs text-slate-600 dark:text-slate-300">
                Dieser Benutzer wird von Entra ID verwaltet (SCIM): Name, E-Mail, Team (Abteilung), Rolle (App-Rolle) und Aktiv-Status werden beim
                nächsten Abgleich wieder aus Entra übernommen.
              </div>
            )}
            <Field label="Stammplatz (wird beim Buchen von „Büro“ vorausgewählt)">
              <DeskSelect value={edit.default_desk_id ?? null} onChange={(v) => setEdit({ ...edit, default_desk_id: v })} />
            </Field>
            <Field label={edit.id ? 'Neues Passwort (optional, für lokale Anmeldung)' : 'Passwort (optional, sonst nur SSO)'}>
              <input
                className={inputCls}
                type="password"
                autoComplete="new-password"
                value={edit.password ?? ''}
                onChange={(e) => setEdit({ ...edit, password: e.target.value })}
                placeholder="mind. 10 Zeichen"
              />
            </Field>
            <label className={`flex items-start gap-2 text-sm ${edit.scim ? 'opacity-60' : ''}`}>
              <input type="checkbox" className="mt-0.5" disabled={edit.scim} checked={edit.planning ?? true} onChange={(e) => setEdit({ ...edit, planning: e.target.checked })} />
              <span>
                In der Planung anzeigen
                <span className="block text-xs text-slate-500 dark:text-slate-400">
                  Aus = reines Verwaltungskonto (z. B. Notfall-Admin): erscheint nicht in der Wochenübersicht, auf dem Screen und in Erinnerungen.
                  {edit.scim && ' Bei Entra-Benutzern gesteuert über die App-Rollen.'}
                </span>
              </span>
            </label>
            {edit.id && edit.id !== me.id && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={edit.active ?? true} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} />
                Aktiv (inaktive Benutzer erscheinen nicht in der Übersicht und können sich nicht anmelden)
              </label>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}

function TeamsTab() {
  const { data: meta } = useMeta();
  const mut = useAdminMutation();
  const [name, setName] = useState('');
  return (
    <>
      <form
        className="mb-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          mut.mutate({ path: '/api/admin/teams', method: 'POST', body: { name } }, { onSuccess: () => setName('') });
        }}
      >
        <input className={inputCls} placeholder="Neues Team" value={name} onChange={(e) => setName(e.target.value)} required />
        <Button type="submit">
          <Plus size={16} /> Anlegen
        </Button>
      </form>
      {mut.error && <Toast kind="error" message={mut.error} onDone={mut.clearError} />}
      <div className={`${card} divide-y divide-slate-100 dark:divide-slate-800`}>
        {meta?.teams.map((t) => (
          <div key={t.id} className="flex items-center gap-2 px-4 py-2">
            <span className="flex-1 text-sm font-medium">{t.name}</span>
            <Button
              variant="ghost"
              onClick={() => {
                const n = prompt('Neuer Name', t.name);
                if (n) mut.mutate({ path: `/api/admin/teams/${t.id}`, method: 'PATCH', body: { name: n } });
              }}
            >
              <Pencil size={15} />
            </Button>
            <Button variant="danger" onClick={() => confirm(`Team „${t.name}“ löschen?`) && mut.mutate({ path: `/api/admin/teams/${t.id}`, method: 'DELETE' })}>
              <Trash2 size={15} />
            </Button>
          </div>
        ))}
        {!meta?.teams.length && <div className="p-6 text-center text-sm text-slate-400 dark:text-slate-500">Noch keine Teams.</div>}
      </div>
    </>
  );
}

function RoomsTab() {
  const { data: meta } = useMeta();
  const mut = useAdminMutation();
  const [room, setRoom] = useState({ name: '', location: '', desks: 4 });
  // Deleting removes future bookings and series on the desk(s) – say how many before asking
  const confirmDelete = async (what: string, query: string, path: string) => {
    const c = await api<{ bookings: number; series: number }>(`/api/admin/desks/impact?${query}`);
    const impact =
      c.bookings || c.series
        ? `\n\nDabei werden ${c.bookings} zukünftige Buchung(en) entfernt und ${c.series} Serie(n) beendet. Die Betroffenen bekommen eine Mail (wenn Mails eingerichtet sind).`
        : '';
    if (confirm(`${what} löschen?${impact}`)) mut.mutate({ path, method: 'DELETE' });
  };
  return (
    <>
      <form
        className={`${card} mb-4 grid gap-2 p-4 sm:grid-cols-[1fr_1fr_110px_auto]`}
        onSubmit={(e) => {
          e.preventDefault();
          mut.mutate(
            { path: '/api/admin/rooms', method: 'POST', body: { name: room.name, location: room.location || null, desks: room.desks } },
            { onSuccess: () => setRoom({ name: '', location: '', desks: 4 }) },
          );
        }}
      >
        <input className={inputCls} placeholder="Raumname, z. B. Office 21" value={room.name} onChange={(e) => setRoom({ ...room, name: e.target.value })} required />
        <input className={inputCls} placeholder="Ort / Etage (optional)" value={room.location} onChange={(e) => setRoom({ ...room, location: e.target.value })} />
        <input
          className={inputCls}
          type="number"
          min={0}
          max={100}
          title="Anzahl Plätze"
          value={room.desks}
          onChange={(e) => setRoom({ ...room, desks: Number(e.target.value) })}
        />
        <Button type="submit">
          <Plus size={16} /> Raum
        </Button>
      </form>
      {mut.error && <Toast kind="error" message={mut.error} onDone={mut.clearError} />}
      <div className="space-y-3">
        {meta?.rooms.map((r) => (
          <div key={r.id} className={`${card} p-4`}>
            <div className="mb-3 flex items-center gap-2">
              <div className="flex-1">
                <div className="font-semibold">{r.name}</div>
                {r.location && <div className="text-xs text-slate-500 dark:text-slate-400">{r.location}</div>}
              </div>
              <Button
                variant="ghost"
                onClick={() => {
                  const n = prompt('Raumname', r.name);
                  if (n) mut.mutate({ path: `/api/admin/rooms/${r.id}`, method: 'PATCH', body: { name: n } });
                }}
              >
                <Pencil size={15} />
              </Button>
              <Button
                variant="danger"
                onClick={() => void confirmDelete(`Raum „${r.name}“ inkl. aller Plätze`, `roomId=${r.id}`, `/api/admin/rooms/${r.id}`)}
              >
                <Trash2 size={15} />
              </Button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {r.desks.map((d) => (
                <span
                  key={d.id}
                  className={`group inline-flex items-center gap-1 rounded-lg py-1 pl-2.5 pr-1 text-sm ring-1 ring-inset ${d.active ? 'bg-white dark:bg-slate-900 ring-slate-200 dark:ring-slate-700' : 'bg-slate-50 dark:bg-slate-800/60 text-slate-400 dark:text-slate-500 ring-slate-100 dark:ring-slate-800 line-through'}`}
                >
                  {d.name}
                  <button
                    title={d.active ? 'Deaktivieren' : 'Aktivieren'}
                    className="rounded px-1 text-xs text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                    onClick={() => mut.mutate({ path: `/api/admin/desks/${d.id}`, method: 'PATCH', body: { active: !d.active } })}
                  >
                    {d.active ? 'aus' : 'an'}
                  </button>
                  <button
                    title="Löschen"
                    className="rounded p-0.5 text-slate-300 dark:text-slate-600 hover:bg-rose-50 dark:hover:bg-rose-500/15 hover:text-rose-600"
                    onClick={() => void confirmDelete(`Platz ${d.name}`, `deskId=${d.id}`, `/api/admin/desks/${d.id}`)}
                  >
                    <Trash2 size={13} />
                  </button>
                </span>
              ))}
              <button
                className="rounded-lg px-2.5 py-1 text-sm text-indigo-600 dark:text-indigo-400 ring-1 ring-inset ring-indigo-200 dark:ring-indigo-800 hover:bg-indigo-50 dark:hover:bg-indigo-500/15"
                onClick={() => {
                  const next = String(r.desks.length + 1).padStart(2, '0');
                  const n = prompt('Platzbezeichnung', next);
                  if (n) mut.mutate({ path: '/api/admin/desks', method: 'POST', body: { roomId: r.id, name: n } });
                }}
              >
                + Platz
              </button>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

const STATES: [string, string][] = [
  ['', 'nur bundesweite'],
  ['BW', 'Baden-Württemberg'],
  ['BY', 'Bayern'],
  ['BE', 'Berlin'],
  ['BB', 'Brandenburg'],
  ['HB', 'Bremen'],
  ['HH', 'Hamburg'],
  ['HE', 'Hessen'],
  ['MV', 'Mecklenburg-Vorpommern'],
  ['NI', 'Niedersachsen'],
  ['NW', 'Nordrhein-Westfalen'],
  ['RP', 'Rheinland-Pfalz'],
  ['SL', 'Saarland'],
  ['SN', 'Sachsen'],
  ['ST', 'Sachsen-Anhalt'],
  ['SH', 'Schleswig-Holstein'],
  ['TH', 'Thüringen'],
];

function HolidaysTab() {
  const [year, setYear] = useState(new Date().getFullYear());
  const [state, setState] = useState(() => localStorage.getItem('deskwise.state') ?? '');
  const [form, setForm] = useState({ day: '', name: '' });
  const { data: holidays } = useQuery({
    queryKey: ['admin', 'holidays', year],
    queryFn: () => api<{ day: string; name: string }[]>(`/api/admin/holidays?year=${year}`),
  });
  const mut = useAdminMutation();
  return (
    <>
      <div className={`${card} mb-4 flex flex-wrap items-end gap-2 p-4`}>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">Jahr</span>
          <input className={`${inputCls} w-24`} type="number" value={year} onChange={(e) => setYear(Number(e.target.value))} />
        </label>
        <label className="block flex-1">
          <span className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">Bundesland</span>
          <Select
            value={state}
            onChange={(e) => {
              setState(e.target.value);
              localStorage.setItem('deskwise.state', e.target.value);
            }}
          >
            {STATES.map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </label>
        <Button onClick={() => mut.mutate({ path: '/api/admin/holidays/generate', method: 'POST', body: { year, state } })}>
          <Wand2 size={16} /> Gesetzliche Feiertage {year} übernehmen
        </Button>
      </div>
      <form
        className="mb-3 flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          mut.mutate({ path: '/api/admin/holidays', method: 'POST', body: form }, { onSuccess: () => setForm({ day: '', name: '' }) });
        }}
      >
        <input className={`${inputCls} w-44`} type="date" value={form.day} onChange={(e) => setForm({ ...form, day: e.target.value })} required />
        <input className={`${inputCls} flex-1`} placeholder="Name, z. B. Betriebsausflug" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
        <Button type="submit">
          <Plus size={16} /> Hinzufügen
        </Button>
      </form>
      {mut.error && <Toast kind="error" message={mut.error} onDone={mut.clearError} />}
      <div className={`${card} divide-y divide-slate-100 dark:divide-slate-800`}>
        {holidays?.map((h) => (
          <div key={h.day} className="flex items-center gap-3 px-4 py-2">
            <span className="w-56 text-sm text-slate-500 dark:text-slate-400">{dayLong(h.day)}</span>
            <span className="flex-1 text-sm font-medium">{h.name}</span>
            <Button variant="danger" onClick={() => mut.mutate({ path: `/api/admin/holidays/${h.day}`, method: 'DELETE' })}>
              <Trash2 size={15} />
            </Button>
          </div>
        ))}
        {holidays?.length === 0 && <div className="p-6 text-center text-sm text-slate-400 dark:text-slate-500">Keine Feiertage für {year}.</div>}
      </div>
    </>
  );
}

type ApiKey = { id: number; name: string; prefix: string; scope: string; created_at: string; last_used_at: string | null; created_by: string | null };

function ApiKeysTab() {
  const { data: keys } = useQuery({ queryKey: ['admin', 'api-keys'], queryFn: () => api<ApiKey[]>('/api/admin/api-keys') });
  const mut = useAdminMutation();
  const [name, setName] = useState('');
  const [created, setCreated] = useState<{ name: string; key: string } | null>(null);
  const screenUrl = `${window.location.origin}/screen`;
  // SCIM tokens are managed under "Microsoft 365"
  const screenKeys = (keys ?? []).filter((k) => k.scope === 'screen');

  return (
    <>
      <div className={`${card} mb-4 flex gap-3 p-4 text-sm text-slate-600 dark:text-slate-300`}>
        <Monitor size={20} className="mt-0.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
        <div>
          <div className="font-semibold text-slate-900 dark:text-slate-100">Office-Screen</div>
          Zeigt die heutige Büro-Belegung ohne Benutzer-Login. Auf dem Bildschirm{' '}
          <a href="/screen" target="_blank" rel="noreferrer" className="font-medium text-indigo-600 dark:text-indigo-400 hover:underline">
            {screenUrl}
          </a>{' '}
          öffnen und einmalig einen API-Key eingeben – er wird im Browser des Screens gespeichert. Ein gelöschter Key sperrt den Screen sofort;
          mit <code className="rounded bg-slate-100 dark:bg-slate-800 px-1">/screen?reset</code> lässt sich der gespeicherte Key am Screen zurücksetzen.
        </div>
      </div>
      <form
        className="mb-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          mut.mutate(
            { path: '/api/admin/api-keys', method: 'POST', body: { name } },
            {
              onSuccess: (res) => {
                setCreated({ name, key: (res as { key: string }).key });
                setName('');
              },
            },
          );
        }}
      >
        <input className={inputCls} placeholder="Name, z. B. Screen Empfang" value={name} onChange={(e) => setName(e.target.value)} required />
        <Button type="submit" disabled={mut.isPending} className="shrink-0 whitespace-nowrap">
          <Plus size={16} /> API-Key
        </Button>
      </form>
      {mut.error && <Toast kind="error" message={mut.error} onDone={mut.clearError} />}
      <div className={`${card} divide-y divide-slate-100 dark:divide-slate-800`}>
        {screenKeys.map((k) => (
          <div key={k.id} className="flex items-center gap-3 px-4 py-2.5">
            <KeyRound size={16} className="shrink-0 text-slate-400 dark:text-slate-500" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{k.name}</div>
              <div className="truncate text-xs text-slate-500 dark:text-slate-400">
                <code>{k.prefix}…</code> · erstellt {dateTime(k.created_at)}
                {k.created_by && ` von ${k.created_by}`} · {k.last_used_at ? `zuletzt benutzt ${dateTime(k.last_used_at)}` : 'noch nicht benutzt'}
              </div>
            </div>
            <Button
              variant="danger"
              title="Löschen"
              onClick={() => confirm(`API-Key „${k.name}“ löschen? Screens mit diesem Key zeigen danach nichts mehr an.`) && mut.mutate({ path: `/api/admin/api-keys/${k.id}`, method: 'DELETE' })}
            >
              <Trash2 size={15} />
            </Button>
          </div>
        ))}
        {keys && screenKeys.length === 0 && <div className="p-6 text-center text-sm text-slate-400 dark:text-slate-500">Noch keine API-Keys.</div>}
      </div>
      {created && (
        <Modal
          title={`API-Key „${created.name}“`}
          onClose={() => setCreated(null)}
          footer={<Button onClick={() => setCreated(null)}>Fertig</Button>}
        >
          <p className="mb-3 text-sm text-slate-600 dark:text-slate-300">
            Der Key wird <b>nur jetzt</b> angezeigt. Am Screen unter <code className="rounded bg-slate-100 dark:bg-slate-800 px-1">{screenUrl}</code> eingeben.
          </p>
          <CopyField value={created.key} />
        </Modal>
      )}
    </>
  );
}
