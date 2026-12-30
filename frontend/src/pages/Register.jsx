import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Mail, User, UserPlus } from 'lucide-react';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useForm } from '@/hooks/useForm';
import { useAuthStatus } from '@/hooks/useAuthStatus';
import { authService } from '@/services/authService';
import { REGISTER_FIELDS, toRegisterPayload, validateRegistration } from '@/utils/authValidation';
import { fieldErrorsFrom, prerequisitesFrom } from '@/utils/apiErrors';
import { Button, Card, FormAlert, Input, PasswordInput, PasswordStrengthMeter } from '@/components/ui';
import { FeatureUnavailable, devDetails } from '@/components/auth/AuthNotices';
import { loginLocation, safeNextParam } from '@/utils/authRedirect';
import CaptchaField, { useCaptcha } from '@/components/auth/CaptchaField';

const EMPTY = { fullName: '', email: '', password: '', confirmPassword: '' };
const NOT_CREATED = 'No account was created.';
export const UNAVAILABLE_MESSAGE = 'Registration is temporarily unavailable. Please try again later.';
export const STATUS_ERROR_MESSAGE = 'Unable to check registration availability. Please try again.';

/**
 * Fail closed: the form opens ONLY when GET /api/auth/status explicitly says registration.available === true.
 *   'checking'    first load (or a retry after a failure) still running → closed
 *   'error'       request failed or the response isn't the expected shape → closed
 *   'unavailable' server says false → closed
 *   'available'   server says true → open
 * A re-check while a valid answer is on screen keeps that answer until the new one arrives (no flicker).
 */
export function registrationAvailability({ status, loading }) {
  const available = status?.registration?.available;
  if (typeof available === 'boolean') return available ? 'available' : 'unavailable';
  return loading ? 'checking' : 'error';
}
/** While registration is off, the server's status is re-checked this often (and when the tab regains focus). */
export const STATUS_RECHECK_MS = 60_000;

/**
 * Turns a POST /api/auth/register error into field errors and a form-level alert.
 * Contract (backend/src/auth/auth.routes.js): 400 VALIDATION_ERROR · 403 REGISTRATION_CLOSED · 409 ACCOUNT_EXISTS · 429 RATE_LIMITED
 * · 503 REGISTRATION_UNAVAILABLE (details = prerequisites) / DATABASE_UNAVAILABLE.
 */
export function describeRegisterError(err) {
  const fieldErrors = fieldErrorsFrom(err, REGISTER_FIELDS);
  if (err?.network) {
    return { fieldErrors, alert: { title: "Can't reach the Madras Auction server", body: `Check your connection and try again. ${NOT_CREATED}` } };
  }
  switch (err?.status) {
    case 400:
      if (err.code === 'CAPTCHA_INVALID') return { fieldErrors, alert: { title: "The security characters didn't match", body: `A new picture is shown. Type its characters and try again. ${NOT_CREATED}` } };
      return { fieldErrors, alert: { title: 'Please check the highlighted fields', body: Object.keys(fieldErrors).length ? null : err.message } };
    case 403:
      return { fieldErrors, alert: { tone: 'warning', title: err.code === 'REGISTRATION_CLOSED' ? "Registration isn't open yet" : "That request wasn't allowed", body: `${err.message} ${NOT_CREATED}` } };
    case 409:
      return {
        fieldErrors,
        alert: { title: 'An account may already exist', body: err.message || 'An account with this email may already exist. Try logging in instead.', showLogin: true },
      };
    case 429:
      return { fieldErrors, alert: { title: 'Too many attempts', body: err.message || 'Please wait a few minutes and try again.' } };
    case 503: {
      const waitingFor = devDetails(prerequisitesFrom(err));
      if (err.code === 'REGISTRATION_UNAVAILABLE' && waitingFor.length) {
        return {
          fieldErrors,
          alert: { tone: 'warning', title: "Registration isn't available yet", list: { intro: 'Account creation is switched off until these are in place:', items: waitingFor, outro: NOT_CREATED } },
        };
      }
      return { fieldErrors, alert: { tone: 'warning', title: 'Registration is temporarily unavailable', body: `${err.message} ${NOT_CREATED}` } };
    }
    default:
      return { fieldErrors, alert: { title: 'Something went wrong', body: `Please try again later. ${NOT_CREATED}` } };
  }
}

export default function Register() {
  useDocumentTitle('Create account');
  const navigate = useNavigate();
  const [sp] = useSearchParams();
  const next = safeNextParam(sp.get('next'));
  const { status: authStatus, loading: statusLoading, reload: reloadStatus } = useAuthStatus();
  const [alert, setAlert] = useState(null);
  const availability = registrationAvailability({ status: authStatus, loading: statusLoading });
  const unavailable = availability !== 'available'; // closed in every other state
  const captcha = useCaptcha(!unavailable);

  // Pick up the latest status, so the form opens by itself once registration is switched on.
  useEffect(() => {
    if (!unavailable) return undefined;
    const recheck = () => { if (document.visibilityState !== 'hidden') reloadStatus(); };
    const timer = setInterval(recheck, STATUS_RECHECK_MS);
    window.addEventListener('focus', recheck);
    document.addEventListener('visibilitychange', recheck);
    return () => { clearInterval(timer); window.removeEventListener('focus', recheck); document.removeEventListener('visibilitychange', recheck); };
  }, [unavailable]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!unavailable) setAlert((a) => (a?.closed ? null : a)); }, [unavailable]);

  const form = useForm({
    initialValues: EMPTY,
    validate: validateRegistration,
    onSubmit: async (values) => {
      if (unavailable || !captcha.ready) return; // defence in depth: the button and fields are disabled too
      setAlert(null);
      const payload = toRegisterPayload(values, captcha.payload());
      try {
        const res = await authService.register(payload);
        // 201 { message, nextStep: 'LOGIN', email }: no session and no email code; the member logs in straight away.
        const email = res?.data?.email ?? payload.email;
        form.reset(EMPTY); // don't keep the password in memory
        const login = loginLocation({ next, email, registered: true });
        navigate(login.to, { replace: true, state: login.state });
      } catch (err) {
        const { fieldErrors, alert: a } = describeRegisterError(err);
        form.setServerErrors(fieldErrors);
        captcha.reload(); // each picture is valid for one try
        // Switched off since the page loaded: refresh the status so the whole form closes.
        if (err?.code === 'REGISTRATION_UNAVAILABLE') { reloadStatus(); setAlert({ ...a, closed: true }); } else setAlert(a);
      }
    },
  });
  const { submitting, isValid } = form;
  const loginLink = loginLocation({ next, email: form.values.email.trim() || undefined });

  return (
    <Card className="p-6 sm:p-8">
      <h1 className="text-2xl">Create your account</h1>
      <p className="mt-1 text-sm text-slate-500">Free to join. Save properties and keep track of auction dates.</p>
      {availability === 'checking' && (
        <FormAlert tone="info" title="Checking registration" className="mt-6">
          <p data-testid="registration-checking">Checking registration availability…</p>
        </FormAlert>
      )}
      {availability === 'available' && authStatus.registration.inviteOnly && (
        <FormAlert tone="info" title="Invited accounts only" className="mt-6">Registration isn&apos;t open to everyone yet. Use the email address you were invited with.</FormAlert>
      )}
      {availability === 'error' && (
        <FormAlert tone="warning" title="Registration unavailable" className="mt-6">
          <p data-testid="registration-status-error">{STATUS_ERROR_MESSAGE}</p>
          <Button type="button" variant="outline" size="sm" className="mt-2" onClick={reloadStatus}>Try again</Button>
        </FormAlert>
      )}
      {availability === 'unavailable' && (
        <FormAlert tone="warning" title="Registration unavailable" className="mt-6">
          <p data-testid="registration-unavailable">{UNAVAILABLE_MESSAGE}</p>
          {devDetails(authStatus.registration.waitingFor).length > 0 && (
            // Development only: production servers send no list, and production builds never show one.
            <FeatureUnavailable className="mt-3" title="Waiting for (development details)" feature={authStatus.registration} />
          )}
        </FormAlert>
      )}

      {alert && !(unavailable && alert.closed) && (
        <FormAlert tone={alert.tone ?? 'error'} title={alert.title} className="mt-6">
          {alert.body}
          {alert.list && (
            <>
              <p>{alert.list.intro}</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 [overflow-wrap:anywhere]">{alert.list.items.map((item) => <li key={item}>{item}</li>)}</ul>
              <p className="mt-1">{alert.list.outro}</p>
            </>
          )}
          {alert.showLogin && (
            <p className="mt-1"><Link to={loginLink.to} state={loginLink.state} className="font-medium text-brand-600 hover:underline">Log in to your account</Link></p>
          )}
        </FormAlert>
      )}

      <form className="mt-6 space-y-4" onSubmit={form.handleSubmit} noValidate aria-busy={submitting}
        aria-describedby={unavailable ? 'registration-unavailable-note' : undefined}>
        <fieldset disabled={submitting || unavailable} className="space-y-4">
          <Input label="Full name" icon={User} autoComplete="name" required maxLength={100} {...form.field('fullName')} />
          <Input label="Email address" type="email" icon={Mail} autoComplete="email" required maxLength={254}
            inputMode="email" autoCapitalize="none" spellCheck={false} {...form.field('email')} />
          <PasswordInput label="Password" autoComplete="new-password" required {...form.field('password')}>
            <PasswordStrengthMeter password={form.values.password} context={form.values} />
          </PasswordInput>
          <PasswordInput label="Confirm password" autoComplete="new-password" required {...form.field('confirmPassword')} />
          <CaptchaField captcha={captcha} disabled={submitting || unavailable} />
        </fieldset>

        <Button type="submit" variant="accent" icon={UserPlus} className="w-full" loading={submitting} disabled={unavailable || !isValid || !captcha.ready || submitting}>
          {submitting ? 'Creating your account…' : 'Create account'}
        </Button>
        {unavailable && (
          <p id="registration-unavailable-note" className="text-center text-xs text-slate-500">
            {availability === 'error' ? STATUS_ERROR_MESSAGE : availability === 'checking' ? 'Checking registration availability…' : UNAVAILABLE_MESSAGE}
          </p>
        )}
        {!unavailable && (!isValid || !captcha.ready) && !submitting && (
          <p className="text-center text-xs text-slate-500">Fill in every field, including the security check, to continue.</p>
        )}
      </form>

      <p className="mt-6 text-center text-sm text-slate-600">
        Already registered? <Link to={loginLink.to} state={loginLink.state} className="font-medium text-brand-600 hover:underline">Log in</Link>
      </p>
    </Card>
  );
}
