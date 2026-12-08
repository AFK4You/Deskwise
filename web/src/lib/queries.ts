import { useEffect, useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type Booking, type Me, type Meta, type SlotValue, type Week } from './api';
import { mondayOf } from './dates';

export function useMe() {
  return useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        return await api<Me>('/api/me');
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: Infinity,
  });
}

export function useMeta() {
  return useQuery({ queryKey: ['meta'], queryFn: () => api<Meta>('/api/meta'), staleTime: 5 * 60_000 });
}

export function useWeek(start: string) {
  return useQuery({
    queryKey: ['week', start],
    queryFn: () => api<Week>(`/api/week?start=${start}`),
    placeholderData: (prev) => prev,
  });
}

/** Lookup: desk id -> "Office 21 · 02" */
export function useDeskLabels() {
  const { data } = useMeta();
  return useMemo(() => {
    const m = new Map<number, { room: string; desk: string; roomId: number }>();
    for (const r of data?.rooms ?? []) for (const d of r.desks) m.set(d.id, { room: r.name, desk: d.name, roomId: r.id });
    return m;
  }, [data]);
}

/** Live updates via Server-Sent Events. */
export function useLiveUpdates(enabled: boolean) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    const es = new EventSource('/api/events');
    es.onmessage = (msg) => {
      try {
        const evt = JSON.parse(msg.data);
        if (evt.type === 'meta') {
          qc.invalidateQueries({ queryKey: ['meta'] });
          qc.invalidateQueries({ queryKey: ['me'] });
          qc.invalidateQueries({ queryKey: ['week'] });
        } else if (evt.type === 'bookings') {
          const weeks = new Set<string>((evt.days as string[]).map(mondayOf));
          for (const w of weeks) qc.invalidateQueries({ queryKey: ['week', w] });
          qc.invalidateQueries({ queryKey: ['rules'] });
        }
      } catch {
        /* ignore malformed */
      }
    };
    return () => es.close();
  }, [enabled, qc]);
}

export type SaveInput = { userId: number; days: string[]; am: SlotValue; pm: SlotValue; repeatWeekly: boolean };

export function useSaveBooking() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: SaveInput) =>
      api<{ ok: true; conflicts: number }>('/api/bookings', { method: 'PUT', body: input }),
    // Optimistic update: the grid reacts instantly, the server confirms in the background.
    onMutate: async (input) => {
      const weeks = [...new Set(input.days.map(mondayOf))];
      const snapshots: [string, Week | undefined][] = [];
      for (const w of weeks) {
        await qc.cancelQueries({ queryKey: ['week', w] });
        const prev = qc.getQueryData<Week>(['week', w]);
        snapshots.push([w, prev]);
        if (!prev) continue;
        const keep = prev.bookings.filter((b) => !(b.user_id === input.userId && input.days.includes(b.day)));
        const added: Booking[] = input.days
          .filter((d) => prev.days.includes(d))
          .flatMap((day) =>
            (['am', 'pm'] as const).map((slot) => ({
              user_id: input.userId,
              day,
              slot,
              status: input[slot].status,
              desk_id: input[slot].status === 'office' ? input[slot].deskId : null,
              recurring: false,
            })),
          );
        qc.setQueryData<Week>(['week', w], { ...prev, bookings: [...keep, ...added] });
      }
      return { snapshots };
    },
    onError: (_e, _input, ctx) => {
      for (const [w, prev] of ctx?.snapshots ?? []) qc.setQueryData(['week', w], prev);
    },
    onSettled: (_d, _e, input) => {
      for (const w of new Set(input.days.map(mondayOf))) qc.invalidateQueries({ queryKey: ['week', w] });
      if (input.repeatWeekly) {
        qc.invalidateQueries({ queryKey: ['week'] });
        qc.invalidateQueries({ queryKey: ['rules'] });
      }
    },
  });
}

/** Remove a user's entries on the given days (series/holidays apply again). */
export function useDeleteBookings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { userId: number; days: string[] }) =>
      api<{ ok: true; removed: number }>('/api/bookings', { method: 'DELETE', body: input }),
    onMutate: async (input) => {
      const snapshots: [string, Week | undefined][] = [];
      for (const w of new Set(input.days.map(mondayOf))) {
        await qc.cancelQueries({ queryKey: ['week', w] });
        const prev = qc.getQueryData<Week>(['week', w]);
        snapshots.push([w, prev]);
        if (prev) {
          qc.setQueryData<Week>(['week', w], {
            ...prev,
            bookings: prev.bookings.filter((b) => !(b.user_id === input.userId && input.days.includes(b.day))),
          });
        }
      }
      return { snapshots };
    },
    onError: (_e, _input, ctx) => {
      for (const [w, prev] of ctx?.snapshots ?? []) qc.setQueryData(['week', w], prev);
    },
    onSettled: (_d, _e, input) => {
      for (const w of new Set(input.days.map(mondayOf))) qc.invalidateQueries({ queryKey: ['week', w] });
    },
  });
}

export type AppConfig = { localAuth: boolean; localAdminsOnly?: boolean; oidc: { label: string } | null; sourceUrl: string };

/** Public app configuration (login options, link to the source code). */
export function useAppConfig() {
  return useQuery({ queryKey: ['config'], queryFn: () => api<AppConfig>('/api/config'), staleTime: Infinity });
}
