import { useState } from 'react';
import { Lock, RefreshCw } from 'lucide-react';
import { Button, FormAlert, Modal } from '@/components/ui';
import { fieldClass, FieldMessage } from '@/components/ui/Input';
import { cn } from '@/utils/format';

/** Multi-line field with the same label / error / hint layout as <Input>. */
export function TextArea({ label, error, hint, className, required, rows = 4, id: givenId, ...props }) {
  const id = givenId ?? `ta-${String(label).replace(/\W+/g, '-').toLowerCase()}`;
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-slate-700">
        {label}{required && <span aria-hidden className="text-danger-600"> *</span>}
      </label>
      <textarea id={id} rows={rows} required={required} className={cn(fieldClass, error && 'border-danger-600')} aria-invalid={!!error}
        aria-describedby={error || hint ? `${id}-msg` : undefined} {...props} />
      <FieldMessage id={`${id}-msg`} error={error} hint={hint} />
    </div>
  );
}

/** Says why saving is off (role, approval switch, writer account, development preview). Nothing when it is on. */
export function WriteStatus({ access }) {
  if (access.canWrite) return null;
  return (
    <div role="note" className="mb-6 flex gap-3 rounded-card border border-warning-600/30 bg-warning-50 p-4 text-sm text-brand-950">
      <Lock className="mt-0.5 size-5 shrink-0" aria-hidden />
      <div>
        <p className="font-semibold">Saving is off</p>
        <p className="mt-1 text-slate-700">{access.reason} You can still fill in the form and check it.</p>
      </div>
    </div>
  );
}

const shorten = (v) => {
  if (v === true) return 'Yes';
  if (v === false) return 'No';
  const s = v == null || v === '' ? '—' : String(v);
  return s.length > 60 ? `${s.slice(0, 57)}…` : s;
};
/** "Field: old → new" lines for the confirmation dialog. */
export function ChangeList({ changes, labels }) {
  return (
    <ul className="mt-1 max-h-64 space-y-1.5 overflow-auto text-sm">
      {changes.map(({ key, from, to }) => (
        <li key={key} className="rounded-md bg-slate-50 px-3 py-2">
          <span className="font-medium text-brand-950">{labels[key] ?? key}</span>
          {from !== undefined && <span className="block text-slate-500 line-through">{shorten(from)}</span>}
          <span className="block text-slate-800">{shorten(to)}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The save flow every Add/Edit form uses: ask → saving → done, or show what went wrong.
 *   const save = useSaveFlow();
 *   save.ask(() => adminService.updateAuction(...), { onSuccess })   // opens the confirmation
 *   <SaveDialogs save={save} title=… message=… confirmLabel=… />
 * 400 with details → field errors (save.fieldErrors) · 409 ADMIN_DUPLICATE* → "Already exists" · other 409 → conflict
 * (reload offered) · anything else → message.
 */
export function useSaveFlow() {
  const [pending, setPending] = useState(null); // { run, onSuccess }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});

  const ask = (run, opts = {}) => { setError(null); setPending({ run, ...opts }); };
  const cancel = () => { if (!busy) setPending(null); };
  const confirm = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      const res = await pending.run();
      setFieldErrors({});
      setPending(null);
      await pending.onSuccess?.(res);
    } catch (err) {
      setPending(null);
      if (err?.status === 400 && err.details?.length) {
        setFieldErrors(Object.fromEntries(err.details.map((d) => [d.field?.split('.').pop(), d.issue])));
        setError({ kind: 'fields', message: err.message || 'Some fields need attention.' });
      } else if (err?.status === 409 && /^ADMIN_DUPLICATE/.test(err?.code ?? '')) {
        setError({ kind: 'duplicate', message: err.message });
      } else if (err?.status === 409) {
        setError({ kind: 'conflict', message: err.message });
      } else {
        setError({ kind: 'other', message: err?.message || 'The change could not be saved. Nothing was changed.' });
      }
    } finally {
      setBusy(false);
    }
  };
  return { open: Boolean(pending), busy, error, fieldErrors, ask, cancel, confirm, clearError: () => setError(null) };
}

/** Confirmation dialog + the result message for a useSaveFlow(). */
export function SaveDialogs({ save, title, message, confirmLabel, children, onReload }) {
  return (
    <>
      {save.error && (
        <FormAlert tone="error" title={{ conflict: 'Someone else saved first', duplicate: 'Already exists' }[save.error.kind] ?? 'Not saved'} className="mb-4">
          <p>{save.error.message}</p>
          {save.error.kind === 'conflict' && onReload && (
            <Button type="button" size="sm" variant="outline" icon={RefreshCw} className="mt-3" onClick={() => { save.clearError(); onReload(); }}>
              Reload the latest version
            </Button>
          )}
        </FormAlert>
      )}
      <Modal open={save.open} onClose={save.cancel} title={title} description={message} role="alertdialog" dismissible={!save.busy} className="max-w-lg">
        {children}
        <div className="mt-5 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" onClick={save.cancel} disabled={save.busy}>Cancel</Button>
          <Button type="button" variant="accent" onClick={save.confirm} loading={save.busy}>{confirmLabel}</Button>
        </div>
      </Modal>
    </>
  );
}
