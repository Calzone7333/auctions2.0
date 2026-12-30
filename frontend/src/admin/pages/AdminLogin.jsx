import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Mail, ShieldCheck } from 'lucide-react';
import BrandMark from '@/components/brand/BrandMark';
import { Button, FormAlert, Input, PasswordInput, Spinner } from '@/components/ui';
import { useForm } from '@/hooks/useForm';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { normalizeEmail, validateEmail } from '@/utils/authValidation';
import { fieldErrorsFrom, prerequisitesFrom } from '@/utils/apiErrors';
import { adminAuthService } from '../services/adminService';
import { ADMIN_PATHS, safeAdminNext } from '../config';
import { logoutIntent } from '../context/AdminSessionContext';
import { SITE } from '@/config/site';

const NOTICES = {
  expired: { tone: 'warning', text: 'Your session ended. Please sign in again.' },
  loggedOut: { tone: 'success', text: "You've been signed out." },
  disabled: { tone: 'error', text: 'This administrator account has been disabled.' },
  locked: { tone: 'error', text: 'This administrator account is temporarily locked after too many failed attempts. Try again later.' },
  passwordChanged: { tone: 'success', text: 'Password changed. Please sign in with your new password.' },
  setupDone: { tone: 'success', text: 'Super Admin account created. Sign in with your new email and password.' },
};
const FIELDS = ['email', 'password'];

const validate = (v) => {
  const e = {};
  const email = validateEmail(v.email);
  if (email) e.email = email;
  if (!v.password) e.password = 'Enter your password.';
  return e;
};

/** Login failures, in words an administrator can act on. Never says whether an account exists. */
function describeLoginError(err) {
  if (err.network) return { tone: 'error', text: `Can't reach ${SITE.name}. Check your connection and try again.` };
  if (err.status === 401) return { tone: 'error', text: 'Incorrect email or password.' };
  if (err.status === 429) return { tone: 'error', text: err.message || 'Too many sign-in attempts. Please wait a few minutes.' };
  if (err.code === 'ADMIN_DISABLED') return NOTICES.disabled;
  if (err.code === 'ADMIN_LOCKED' || err.status === 423) return NOTICES.locked;
  if (err.code === 'ADMIN_AUTH_UNAVAILABLE') return { tone: 'warning', text: "Admin sign-in isn't enabled yet.", list: prerequisitesFrom(err) };
  if (err.code === 'CSRF_INVALID' || err.code === 'ORIGIN_NOT_ALLOWED') return { tone: 'error', text: 'Your session check failed. Refresh the page and try again.' };
  return { tone: 'error', text: 'Sign-in failed. Please try again.' };
}

/**
 * /admin/login: the Admin Panel's OWN sign-in (email and password) against
 * `auctionhub_admins`. It is independent of the public site: a public account, even one marked ADMIN in the shared
 * users table, cannot sign in here. The session is an HttpOnly cookie set by the server; nothing is stored in the
 * browser. There is no admin registration and no default account.
 */
export default function AdminLogin() {
  useDocumentTitle('Admin sign in');
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const next = safeAdminNext(params.get('next'));
  const [alert, setAlert] = useState(() => NOTICES[location.state?.reason] ?? null);
  const [availability, setAvailability] = useState(null);
  const [checking, setChecking] = useState(true);

  const proceed = (data) => navigate(data?.mustChangePassword ? `${ADMIN_PATHS.changePassword}?next=${encodeURIComponent(next)}` : next, { replace: true });

  // A new redirect to this page (session ended / signed out) replaces the notice.
  useEffect(() => {
    logoutIntent.current = false;
    if (NOTICES[location.state?.reason]) setAlert(NOTICES[location.state.reason]);
  }, [location.key]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let live = true;
    adminAuthService.status().then((r) => live && setAvailability(r?.data ?? { available: false }))
      .catch(() => live && setAvailability(null));
    // Already signed in to the admin panel (cookie still valid)? Go straight on. Only a deliberate sign-out stays here.
    if (location.state?.reason === 'loggedOut') setChecking(false);
    else {
      adminAuthService.session()
        .then((r) => live && proceed(r?.data))
        .catch(() => live && setChecking(false));
    }
    return () => { live = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const form = useForm({
    initialValues: { email: location.state?.reason === 'setupDone' ? location.state.email ?? '' : '', password: '' },
    validate,
    onSubmit: async (v) => {
      setAlert(null);
      try {
        const res = await adminAuthService.login({ email: normalizeEmail(v.email), password: v.password });
        proceed(res?.data);
      } catch (err) {
        const fields = err.status === 400 ? fieldErrorsFrom(err, FIELDS) : {};
        if (Object.keys(fields).length) form.setServerErrors(fields);
        else setAlert(describeLoginError(err));
        form.setValue('password', '');
      }
    },
  });

  if (checking) return <Shell><div className="py-10"><Spinner /></div></Shell>;

  const unavailable = availability && availability.available === false;

  return (
    <Shell>
      <h1 className="text-2xl">Administrator sign in</h1>
      <p className="mt-1 text-sm text-slate-500">For {SITE.name} staff only. Separate from customer accounts; checked on every request.</p>

      {unavailable && (
        <FormAlert tone="warning" title="Admin sign-in isn't enabled yet" className="mt-6">
          Administrator accounts are waiting for setup, so no one can sign in to the admin panel at the moment.
          {availability.waitingFor?.length > 0 && (
            <ul className="mt-1 list-disc pl-5 text-xs">{availability.waitingFor.map((w) => <li key={w}>{w}</li>)}</ul>
          )}
        </FormAlert>
      )}

      {alert && (
        <FormAlert tone={alert.tone} title={alert.title} className="mt-6">
          {alert.text}
          {alert.list?.length > 0 && <ul className="mt-1 list-disc pl-5 text-xs">{alert.list.map((w) => <li key={w}>{w}</li>)}</ul>}
        </FormAlert>
      )}

      <form onSubmit={form.handleSubmit} noValidate className="mt-6 space-y-4">
        <Input label="Email" type="email" autoComplete="username" icon={Mail} required {...form.field('email')} />
        <PasswordInput label="Password" autoComplete="current-password" required {...form.field('password')} />
        <Button type="submit" className="w-full" loading={form.submitting} disabled={unavailable}>Sign in</Button>
      </form>

      <p className="mt-6 flex items-center gap-1.5 text-xs text-slate-500">
        <ShieldCheck className="size-3.5 text-success-600" />Administrator accounts are created by the site owner. There is no public sign-up.
      </p>
      <p className="mt-2 text-xs text-slate-500"><Link to="/" className="font-medium text-brand-700 hover:text-brand-900">← Back to {SITE.name}</Link></p>
    </Shell>
  );
}

export function Shell({ children }) {
  return (
    <main className="grid min-h-screen bg-canvas lg:grid-cols-[1fr_minmax(0,560px)]">
      <div className="relative hidden overflow-hidden bg-brand-950 p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="flex items-center gap-2 font-semibold">
          <BrandMark className="size-10 ring-1 ring-white/10 rounded-[11px]" />
          <span className="text-lg tracking-tight">{SITE.name} <span className="text-accent-300">Admin</span></span>
        </div>
        <div>
          <p className="text-3xl leading-tight font-semibold tracking-tight">Run the catalogue with confidence.</p>
          <p className="mt-3 max-w-md text-white/70">Auctions, banks, categories and reports from the live database, behind server-checked administrator access.</p>
        </div>
        <p className="text-xs text-white/40">Separate admin accounts · account lock-out · HttpOnly session checked on every request</p>
        <div aria-hidden className="pointer-events-none absolute -right-24 -bottom-24 size-96 rounded-full bg-accent-400/10" />
      </div>
      <div className="flex flex-col items-center justify-center gap-6 px-4 py-12 sm:px-8">
        {/* Below lg the brand panel is hidden: the logo goes above the card instead. */}
        <p className="flex items-center gap-2.5 font-semibold text-brand-950 lg:hidden"><BrandMark className="size-9" /><span className="text-lg tracking-tight">{SITE.name} <span className="text-accent-600">Admin</span></span></p>
        <div className="w-full max-w-md rounded-card border border-line bg-surface p-6 shadow-card sm:p-8">{children}</div>
      </div>
    </main>
  );
}
