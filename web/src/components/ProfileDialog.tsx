import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Armchair, Check } from 'lucide-react';
import { api, type Me } from '../lib/api';
import { useMeta } from '../lib/queries';
import { DeskSelect } from './DeskSelect';
import { Button, Modal } from './ui';

export function ProfileDialog({ me, onClose }: { me: Me; onClose: () => void }) {
  const qc = useQueryClient();
  const { data: meta } = useMeta();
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
          Mein Profil <span className="font-normal text-slate-500">· {me.name}</span>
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
        {error && <div className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</div>}
        <div>
          <span className="mb-1 block text-xs font-medium text-slate-500">Team</span>
          <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700 ring-1 ring-inset ring-slate-200">
            {meta?.teams.find((t) => t.id === me.team_id)?.name ?? 'Kein Team'}
          </div>
          <span className="mt-1 block text-xs text-slate-500">Das Team legt die Verwaltung fest.</span>
        </div>
        {!me.planning && (
          <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
            Dies ist ein reines Verwaltungskonto: Es erscheint nicht in der Wochenübersicht und auf dem Office-Screen.
          </div>
        )}
        {me.planning && (
        <label className="block">
          <span className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-500">
            <Armchair size={14} /> Stammplatz
          </span>
          <DeskSelect value={deskId} onChange={setDeskId} />
          <span className="mt-1.5 block text-xs text-slate-500">
            Wird beim Buchen von „Büro“ automatisch vorausgewählt, wenn er frei ist. Andere können den Platz trotzdem buchen.
          </span>
        </label>
        )}
      </div>
    </Modal>
  );
}
