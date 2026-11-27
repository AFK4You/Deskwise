import type { Status } from './api';

export const STATUS: Record<Status, { label: string; cell: string; button: string; dot: string }> = {
  office: {
    label: 'Büro',
    cell: 'bg-indigo-900 text-white',
    button: 'bg-indigo-900 text-white hover:bg-indigo-800',
    dot: 'bg-indigo-900',
  },
  home: {
    label: 'Homeoffice',
    cell: 'bg-sky-600 text-white',
    button: 'bg-sky-600 text-white hover:bg-sky-500',
    dot: 'bg-sky-600',
  },
  vacation: {
    label: 'Urlaub',
    cell: 'bg-amber-400 text-amber-950',
    button: 'bg-amber-400 text-amber-950 hover:bg-amber-300',
    dot: 'bg-amber-400',
  },
  out: {
    label: 'Außer Haus',
    cell: 'bg-orange-500 text-white',
    button: 'bg-orange-500 text-white hover:bg-orange-400',
    dot: 'bg-orange-500',
  },
  absent: {
    label: 'Abwesend',
    cell: 'bg-rose-500 text-white',
    button: 'bg-rose-500 text-white hover:bg-rose-400',
    dot: 'bg-rose-500',
  },
  school: {
    label: 'Schule',
    cell: 'bg-violet-200 text-violet-950',
    button: 'bg-violet-200 text-violet-950 hover:bg-violet-100',
    dot: 'bg-violet-300',
  },
  holiday: {
    label: 'Feiertag',
    cell: 'bg-white dark:bg-slate-900 text-orange-600 dark:text-orange-400 ring-1 ring-inset ring-orange-200 dark:ring-orange-800',
    button: 'bg-white dark:bg-slate-900 text-orange-600 dark:text-orange-400 ring-1 ring-inset ring-orange-300 dark:ring-orange-700 hover:bg-orange-50 dark:hover:bg-orange-500/15',
    dot: 'bg-orange-200',
  },
  unknown: {
    label: 'Unbekannt',
    cell: 'bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500',
    button: 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700',
    dot: 'bg-slate-300 dark:bg-slate-600',
  },
};

export const STATUS_ORDER: Status[] = ['office', 'home', 'vacation', 'out', 'absent', 'school', 'holiday', 'unknown'];
