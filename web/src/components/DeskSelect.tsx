import { useMeta } from '../lib/queries';
import { Select } from './ui';

/** Desk picker grouped by room. Inactive desks are only listed if currently selected. */
export function DeskSelect({
  value,
  onChange,
  emptyLabel = 'Kein Stammplatz',
}: {
  value: number | null;
  onChange: (deskId: number | null) => void;
  emptyLabel?: string;
}) {
  const { data: meta } = useMeta();
  return (
    <Select value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      <option value="">{emptyLabel}</option>
      {meta?.rooms.map((room) => {
        const desks = room.desks.filter((d) => d.active || d.id === value);
        if (!desks.length) return null;
        return (
          <optgroup key={room.id} label={room.location ? `${room.name} · ${room.location}` : room.name}>
            {desks.map((d) => (
              <option key={d.id} value={d.id}>
                {room.name} · Platz {d.name}
                {d.active ? '' : ' (deaktiviert)'}
              </option>
            ))}
          </optgroup>
        );
      })}
    </Select>
  );
}
