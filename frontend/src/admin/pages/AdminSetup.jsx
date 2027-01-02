import { useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { KeyRound, Mail, ShieldCheck, User } from 'lucide-react';
import { Button, FormAlert, Input, PasswordInput, PasswordStrengthMeter, Spinner } from '@/components/ui';
import { useForm } from '@/hooks/useForm';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { REGISTER_FIELDS, toRegisterPayload, validateRegistration } from '@/utils/authValidation';
import { fieldErrorsFrom, prerequisitesFrom } from '@/utils/apiErrors';
import { adminAuthService } from '../services/adminService';
import { ADMIN_PATHS } from '../config';
import { Shell } from './AdminLogin';

const keyFrom = (hash) => new URLSearchParams(String(hash).replace(/^#/, '')).get('key') ?? '';
/**
 * Development builds only (`vite` dev server; the constant false in a production build): without a key, or with one the
 * server refuses, ask for the key instead of silently showing the sign-in page, so a link that lost its #key= part can be
 * recovered by pasting the key. The server still checks it exactly as before. Production keeps the silent redirect, so a
 * stranger there can't tell that a setup page exists.
 */
const keyPromptEnabled = () => import.meta.env.DEV === true;
const EMPTY = { fullName: '', email: '', password: '', confirmPassword: '' };

/**
 * /admin/setup#key=<ADMIN_SETUP_KEY>: creates the FIRST administrator, always SUPER_ADMIN (the server sets the role).
 * The key is in the fragment, which browsers never send to a server or in a Referer, and it is removed from the address
 * bar at once. Without a valid key, or once any admin exists, the server says closed and only the normal sign-in is shown
 * (in a development build: the setup-key field, see keyPromptEnabled).
 */
export default function AdminSetup() {
  useDocumentTitle('Admin setup');
  const navigate = useNavigate();
  const { hash } = useLocation();
  const [key, setKey] = useState(() => keyFrom(hash));
  const [state, setState] = useState({ status: 'checking' });
  const [alert, setAlert] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!keyFrom(hash)) return;
    setKey(keyFrom(hash));
    navigate(ADMIN_PATHS.setup, { replace: true });
  }, [hash]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!key) return undefined;
    let live = true;
    setState({ status: 'checking' });
    adminAuthService.setupStatus(key)
      .then((r) => live && setState({ status: r?.data?.open === true ? 'open' : 'closed' }))
      .catch((e) => live && setState({ status: 'error', waitingFor: prerequisitesFrom(e), notReady: e.code === 'ADMIN_AUTH_UNAVAILABLE' }));
    return () => { live = false; };
  }, [key, attempt]);

  const form = useForm({
    initialValues: EMPTY,
    validate: validateRegistration,
    onSubmit: async (v) => {
      setAlert(null);
      try {
        const payload = toRegisterPayload(v);
        await adminAuthService.setup(key, payload);
        form.reset(EMPTY); // don't keep the password in memory
        navigate(ADMIN_PATHS.login, { replace: true, state: { reason: 'setupDone', email: payload.email } });
      } catch (err) {
        if (err.code === 'ADMIN_SETUP_CLOSED') { setState({ status: 'closed' }); return; }
        const fields = err.status === 400 ? fieldErrorsFrom(err, REGISTER_FIELDS) : {};
        form.setServerErrors(fields);
        if (!Object.keys(fields).length) setAlert(err.network || err.status === 429 ? err.message : 'The account could not be created. Please try again.');
      }
    },
  });

  if (!key || state.status === 'closed') {
    if (!keyPromptEnabled()) return <Navigate to={ADMIN_PATHS.login} replace />;
    return <KeyPrompt refused={Boolean(key)} onKey={(k) => { setAlert(null); setKey(k); setAttempt((n) => n + 1); }} />;
  }
  if (state.status === 'checking') return <Shell><div className="py-10"><Spinner /></div></Shell>;
  if (state.status === 'error') {
    return (
      <Shell>
        <h1 className="text-2xl">Admin setup</h1>
        <FormAlert tone="warning" title={state.notReady ? "Admin setup isn't ready yet" : "Setup couldn't be checked"} className="mt-6">
          {state.notReady ? 'The server settings for admin sign-in are not complete.' : 'Check your connection and try again.'}
          {state.waitingFor?.length > 0 && <ul className="mt-1 list-disc pl-5 text-xs">{state.waitingFor.map((w) => <li key={w}>{w}</li>)}</ul>}
        </FormAlert>
        <Button className="mt-6 w-full" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
      </Shell>
    );
  }

  return (
    <Shell>
      <h1 className="text-2xl">Create the Super Admin</h1>
      <p className="mt-1 text-sm text-slate-500">This is done once. You will use this email and password for every admin sign-in.</p>
      {alert && <FormAlert tone="error" className="mt-6">{alert}</FormAlert>}
      <form onSubmit={form.handleSubmit} noValidate className="mt-6 space-y-4" aria-busy={form.submitting}>
        <Input label="Name" autoComplete="name" icon={User} required maxLength={100} {...form.field('fullName')} />
        <Input label="Email" type="email" autoComplete="username" icon={Mail} required maxLength={254} autoCapitalize="none" spellCheck={false} {...form.field('email')} />
        <PasswordInput label="Password" autoComplete="new-password" required {...form.field('password')}>
          <PasswordStrengthMeter password={form.values.password} context={form.values} />
        </PasswordInput>
        <PasswordInput label="Confirm Password" autoComplete="new-password" required {...form.field('confirmPassword')} />
        <Button type="submit" className="w-full" loading={form.submitting}>Create Super Admin</Button>
      </form>
      <p className="mt-6 flex items-center gap-1.5 text-xs text-slate-500">
        <ShieldCheck className="size-3.5 shrink-0 text-success-600" />After this, setup closes permanently and only the sign-in page remains.
      </p>
    </Shell>
  );
}

/** Development only: paste the one-time setup key. Nothing is stored; the server decides whether it opens setup. */
function KeyPrompt({ refused, onKey }) {
  const [value, setValue] = useState('');
  const submit = (e) => { e.preventDefault(); const k = value.trim(); setValue(''); if (k) onKey(k); };
  return (
    <Shell>
      <h1 className="text-2xl">Admin setup</h1>
      <p className="mt-1 text-sm text-slate-500">Paste the one-time setup key to create the first Super Admin.</p>
      {refused && (
        <FormAlert tone="warning" className="mt-6" title="Setup is not open">
          That key isn&apos;t valid, or setup has already been completed. If an administrator already exists, use the sign-in page.
        </FormAlert>
      )}
      <form onSubmit={submit} noValidate className="mt-6 space-y-4">
        <PasswordInput label="Setup key" name="setupKey" autoComplete="off" spellCheck={false} required value={value} onChange={(e) => setValue(e.target.value)} />
        <Button type="submit" className="w-full" icon={KeyRound} disabled={!value.trim()}>Continue</Button>
      </form>
      <p className="mt-6 text-center text-sm"><a href={ADMIN_PATHS.login} className="font-medium text-brand-700 hover:text-brand-900">Go to sign in</a></p>
      <p className="mt-4 text-xs text-slate-400">Shown in development builds only.</p>
    </Shell>
  );
}
