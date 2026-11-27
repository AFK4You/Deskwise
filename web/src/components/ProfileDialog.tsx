import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Armchair, Check } from 'lucide-react';
import { api, type Me } from '../lib/api';
import { useMeta } from '../lib/queries';
import { DeskSelect } from './DeskSelect';
import { Button, Modal, Select } from './ui';

export function ProfileDialog({ me, onClose }: { me: Me; onClose: () => void }) {
  const qc = useQueryClient();
  const { data: meta } = useMeta();
  const [teamId, setTeamId] = useState<number | null>(me.team_id);
  const [deskId, setDeskId] = useState<number | null>(me.default_desk_id);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await api('/api/me', { method: 'PATCH', body: { teamId, defaultDeskId: deskId } });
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
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-500">Team</span>
          <Select value={teamId ?? ''} onChange={(e) => setTeamId(e.target.value ? Number(e.target.value) : null)}>
            <option value="">Kein Team</option>
            {meta?.teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="block">
          <span className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-500">
            <Armchair size={14} /> Stammplatz
          </span>
          <DeskSelect value={deskId} onChange={setDeskId} />
          <span className="mt-1.5 block text-xs text-slate-500">
            Wird beim Buchen von „Büro“ automatisch vorausgewählt, wenn er frei ist. Andere können den Platz trotzdem buchen.
          </span>
        </label>
      </div>
    </Modal>
  );
}
