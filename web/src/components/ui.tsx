import { useEffect, useState, type ReactNode } from 'react';
import { X, Copy } from 'lucide-react';

export function Modal({
  title,
  onClose,
  children,
  footer,
  wide,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 backdrop-blur-[2px] sm:items-center sm:p-4" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        className={`flex max-h-[92vh] w-full flex-col rounded-t-2xl bg-white dark:bg-slate-900 shadow-2xl sm:rounded-2xl ${wide ? 'sm:max-w-3xl' : 'sm:max-w-lg'}`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 px-5 py-4">
          <h2 className="text-base font-semibold">{title}</h2>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-600 dark:hover:text-slate-300" aria-label="Schließen">
            <X size={18} />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-slate-100 dark:border-slate-800 px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

export function Button({
  variant = 'primary',
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' | 'danger' | 'outline' }) {
  const styles = {
    primary: 'bg-indigo-600 text-white hover:bg-indigo-500 shadow-sm',
    outline: 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 ring-1 ring-inset ring-slate-200 dark:ring-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800',
    ghost: 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800',
    danger: 'text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/15',
  }[variant];
  return (
    <button
      className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${styles} ${className}`}
      {...props}
    />
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode }) {
  return (
    <label className="inline-flex cursor-pointer select-none items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative h-5 w-9 rounded-full transition ${checked ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-600'}`}
      >
        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${checked ? 'left-[18px]' : 'left-0.5'}`} />
      </button>
      {label}
    </label>
  );
}

export const inputCls =
  'w-full rounded-lg border-0 bg-white dark:bg-slate-900 px-3 py-2 text-sm ring-1 ring-inset ring-slate-200 dark:ring-slate-700 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:ring-2 focus:ring-indigo-500 outline-none';

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`${inputCls} pr-8 ${props.className ?? ''}`} />;
}

export function Toast({ message, kind = 'info', onDone }: { message: string; kind?: 'info' | 'error'; onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, 4000);
    return () => clearTimeout(t);
  }, [onDone]);
  return (
    <div className="fixed bottom-4 left-1/2 z-[60] -translate-x-1/2 px-4">
      <div className={`rounded-xl px-4 py-3 text-sm font-medium text-white shadow-lg ${kind === 'error' ? 'bg-rose-600' : 'bg-slate-900 dark:bg-slate-700'}`}>
        {message}
      </div>
    </div>
  );
}

/** Read-only text with a copy button (keys, tokens, URLs). */
export function CopyField({ label, value }: { label?: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable: the text can still be selected */
    }
  };
  return (
    <div>
      {label && <span className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">{label}</span>}
      <div className="flex gap-2">
        <input className={`${inputCls} font-mono text-xs`} readOnly value={value} onFocus={(e) => e.target.select()} />
        <Button variant="outline" className="shrink-0" onClick={copy}>
          <Copy size={14} /> {copied ? 'Kopiert' : 'Kopieren'}
        </Button>
      </div>
    </div>
  );
}

/** "Deskwise ist freie Software (AGPL-3.0) · Quellcode" – the source offer required by the AGPL. */
export function SourceNote({ url, className = '' }: { url?: string; className?: string }) {
  if (!url) return null;
  return (
    <p className={`text-xs text-slate-400 dark:text-slate-500 ${className}`}>
      Deskwise ist freie Software unter der{' '}
      <a href="https://www.gnu.org/licenses/agpl-3.0.html" target="_blank" rel="noreferrer" className="underline hover:text-slate-600 dark:hover:text-slate-300">
        AGPL-3.0
      </a>{' '}
      ·{' '}
      <a href={url} target="_blank" rel="noreferrer" className="underline hover:text-slate-600 dark:hover:text-slate-300">
        Quellcode
      </a>
    </p>
  );
}

/** Profile photo from Entra, otherwise initials. Size via classes (no inline styles: CSP). */
export function Avatar({
  user,
  src,
  className = 'h-7 w-7 text-[11px]',
}: {
  user: { id: number; name: string; photo: string | null };
  /** own URL, e.g. a blob: URL on the office screen */
  src?: string | null;
  className?: string;
}) {
  const parts = user.name.split(/\s+/).filter(Boolean);
  const initials = (parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : (parts[0] ?? '?').slice(0, 2)).toLocaleUpperCase('de');
  const url = src !== undefined ? src : user.photo ? `/api/users/${user.id}/photo?v=${user.photo}` : null;
  if (url) return <img src={url} alt="" className={`shrink-0 rounded-full object-cover ${className}`} />;
  return (
    <span
      aria-hidden
      className={`flex shrink-0 items-center justify-center rounded-full bg-indigo-100 font-semibold text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300 ${className}`}
    >
      {initials}
    </span>
  );
}
