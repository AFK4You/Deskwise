export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: opts.method ?? 'GET',
    credentials: 'same-origin',
    headers: {
      'x-deskwise': '1',
      ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 401 && !path.startsWith('/api/auth/') && path !== '/api/me') {
    window.location.href = '/login';
  }
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `Fehler ${res.status}`);
  return data as T;
}

export type Status = 'office' | 'home' | 'vacation' | 'out' | 'absent' | 'holiday' | 'school' | 'unknown';
export type Slot = 'am' | 'pm';

/** photo: version of the profile photo from Entra (null = initials) */
export type Me = { id: number; email: string; name: string; role: 'user' | 'admin'; team_id: number | null; default_desk_id: number | null; planning: boolean; photo: string | null };
export type Team = { id: number; name: string };
export type Desk = { id: number; room_id: number; name: string; active: boolean };
export type Room = { id: number; name: string; location: string | null; sort: number; desks: Desk[] };
export type Meta = { teams: Team[]; rooms: Room[]; seriesWeeksAhead: number };
export type Booking = {
  user_id: number;
  day: string;
  slot: Slot;
  status: Status;
  desk_id: number | null;
  recurring: boolean;
};
/** Series half-day left empty because the series' desk is taken (by an older series or a booking) */
export type Blocked = { user_id: number; day: string; slot: Slot; desk_id: number };
export type WeekUser = { id: number; name: string; team_id: number | null; default_desk_id: number | null; photo: string | null };
export type Week = {
  start: string;
  days: string[];
  today: string;
  users: WeekUser[];
  bookings: Booking[];
  holidays: { day: string; name: string }[];
  blocked: Blocked[];
};
export type Rule = {
  id: number;
  user_id: number;
  weekday: number;
  am_status: Status;
  am_desk_id: number | null;
  pm_status: Status;
  pm_desk_id: number | null;
  valid_from: string;
  /** Days on which the series' desk is taken – nothing is entered there */
  blocked_days: string[];
};
export type SlotValue = { status: Status; deskId: number | null };
