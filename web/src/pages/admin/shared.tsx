import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';

export function useAdminMutation() {
  const qc = useQueryClient();
  const [error, setError] = useState('');
  const m = useMutation({
    mutationFn: (args: { path: string; method: string; body?: unknown }) => api(args.path, { method: args.method, body: args.body }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['meta'] });
      qc.invalidateQueries({ queryKey: ['admin'] });
      qc.invalidateQueries({ queryKey: ['week'] });
    },
    onError: (e) => setError((e as Error).message),
  });
  return { ...m, error, clearError: () => setError('') };
}

export const card = 'rounded-2xl bg-white shadow-sm ring-1 ring-slate-200';

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-slate-500">{label}</span>
      {children}
    </label>
  );
}
