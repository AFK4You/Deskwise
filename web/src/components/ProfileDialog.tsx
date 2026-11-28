import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Armchair, Check } from 'lucide-react';
import { api, type Me } from '../lib/api';
import { useAppConfig, useMeta } from '../lib/queries';
import { DeskSelect } from './DeskSelect';
import { Button, Modal, SourceNote } from './ui';

export function ProfileDialog({ me, onClose }: { me: Me; onClose: () => void }) {
  const qc = useQueryClient();
  const { data: meta } = useMeta();
  const { data: appConfig } = useAppConfig();
  const [deskId, setDeskId] = useState<number | null>(me.default_desk_id);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await api('/api/me', { method: 'PATCH', body: { defaultDeskId: deskId } });
      await qc.invalidateQueries({ queryKey: ['me'] });
      qc.invalidateQueries({ queryKey: ['week'] });
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={
        <span>
          Mein Profil <span className="font-normal text-slate-500 dark:text-slate-400">· {me.name}</span>
        </span>
      }
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Abbrechen
          </Button>
          <Button onClick={save} disabled={busy}>
            <Check size={16} /> Speichern
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <div className="rounded-lg bg-rose-50 dark:bg-rose-500/15 px-3 py-2 text-sm text-rose-700 dark:text-rose-300">{error}</div>}
        <div>
          <span className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">Team</span>
          <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-sm text-slate-700 dark:text-slate-200 ring-1 ring-inset ring-slate-200 dark:ring-slate-700">
            {meta?.teams.find((t) => t.id === me.team_id)?.name ?? 'Kein Team'}
          </div>
          <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">Das Team legt die Verwaltung fest.</span>
        </div>
        {!me.planning && (
          <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-sm text-slate-600 dark:text-slate-300">
            Dies ist ein reines Verwaltungskonto: Es erscheint nicht in der Wochenübersicht und auf dem Office-Screen.
          </div>
        )}
        {me.planning && (
        <label className="block">
          <span className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
            <Armchair size={14} /> Stammplatz
          </span>
          <DeskSelect value={deskId} onChange={setDeskId} />
          <span className="mt-1.5 block text-xs text-slate-500 dark:text-slate-400">
            Wird beim Buchen von „Büro“ automatisch vorausgewählt, wenn er frei ist. Andere können den Platz trotzdem buchen.
          </span>
        </label>
        )}
        <SourceNote url={appConfig?.sourceUrl} className="border-t border-slate-100 pt-3 dark:border-slate-800" />
      </div>
    </Modal>
  );
}
