import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { KeyRound, Mail, MailCheck, Send } from 'lucide-react';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { authService } from '@/services/authService';
import { validateEmail } from '@/utils/authValidation';
import { loginLocation, safeNextParam } from '@/utils/authRedirect';
import { Button, Card, Input } from '@/components/ui';
import { AuthErrorAlert, describeAuthError } from '@/components/auth/AuthNotices';
import CaptchaField, { useCaptcha } from '@/components/auth/CaptchaField';

/** Same as the server's one-email-a-minute limit (RESEND_COOLDOWN_SECONDS). */
const RESEND_WAIT_SECONDS = 60;

const CODE_RE = /^\d{6}$/;
const cleanCode = (v) => String(v ?? '').replace(/\D/g, '').slice(0, 6);

/**
 * "Verify your email": OPTIONAL (owner's decision 29 Dec 2026). Registration goes straight to Login and nothing on the
 * site links here; it is reached only from the link in a verification email, which fills in ?email= and ?code=.
 * "Send a new code" replaces the code (one a minute) and needs SMTP on the server.
 */
export default function VerifyEmail() {
  useDocumentTitle('Verify your email');
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const next = safeNextParam(sp.get('next'));
  const [email, setEmail] = useState(sp.get('email') ?? '');
  const [code, setCode] = useState(cleanCode(sp.get('code')));
  const [attempted, setAttempted] = useState(false);
  const [alert, setAlert] = useState(null);
  const [busy, setBusy] = useState(false);
  // "Send a new code": its own security picture, loaded only when asked for.
  const [resendOpen, setResendOpen] = useState(false);
  const [resendBusy, setResendBusy] = useState(false);
  const [resendAttempted, setResendAttempted] = useState(false);
  const [resendAlert, setResendAlert] = useState(null);
  const [wait, setWait] = useState(0);
  const captcha = useCaptcha(resendOpen);
  useEffect(() => {
    if (wait <= 0) return undefined;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const errors = { email: validateEmail(email), code: CODE_RE.test(code) ? '' : 'Enter the 6-digit code from the email.' };
  const login = loginLocation({ next, email: email.trim() || undefined });

  const onSubmit = async (e) => {
    e.preventDefault();
    setAttempted(true);
    if (errors.email || errors.code || busy) return;
    setBusy(true); setAlert(null);
    try {
      const res = await authService.verifyEmail({ email: email.trim(), code });
      const to = loginLocation({ next, email: res?.data?.email ?? email.trim() });
      navigate(to.to, { replace: true, state: { ...to.state, verified: true } });
    } catch (err) {
      if (err?.code === 'EMAIL_ALREADY_VERIFIED') setAlert({ tone: 'success', title: 'Already verified', body: err.message });
      else if (err?.code === 'INVALID_CODE') setAlert({ tone: 'error', title: "That code didn't work", body: err.message });
      else setAlert(describeAuthError(err, { notDone: 'Your email has not been verified yet.' }));
    } finally {
      setBusy(false);
    }
  };

  const onResend = async () => {
    setResendAttempted(true);
    if (errors.email || !captcha.ready || resendBusy || wait > 0) return;
    setResendBusy(true); setResendAlert(null);
    try {
      const res = await authService.resendVerification({ email: email.trim(), ...captcha.payload() });
      setResendAlert({ tone: 'success', title: 'Check your email', body: res?.data?.message ?? 'If this email has an account waiting for verification, we have sent a new code.' });
      setResendAttempted(false);
      setWait(RESEND_WAIT_SECONDS);
      setCode('');
    } catch (err) {
      setResendAlert(describeAuthError(err, { notDone: 'No new code was sent.' }));
    } finally {
      setResendBusy(false);
      captcha.reload(); // each picture is valid for one try
    }
  };

  return (
    <Card className="p-6 sm:p-8">
      <div className="flex items-center gap-3">
        <span className="inline-flex size-10 items-center justify-center rounded-full bg-brand-50 text-brand-600"><MailCheck className="size-5" aria-hidden /></span>
        <h1 className="text-2xl">Verify your email</h1>
      </div>
      <p className="mt-2 text-sm text-slate-500">Enter the 6-digit code from your verification email. This is optional: you can log in without it.</p>
      <AuthErrorAlert alert={alert} className="mt-6" />

      <form className="mt-6 space-y-4" onSubmit={onSubmit} noValidate aria-busy={busy}>
        <fieldset disabled={busy} className="space-y-4">
          <Input label="Email address" name="email" type="email" icon={Mail} autoComplete="email" required inputMode="email" autoCapitalize="none" spellCheck={false}
            maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} error={attempted ? errors.email : ''} />
          <Input label="Verification code" name="code" icon={KeyRound} autoComplete="one-time-code" required inputMode="numeric" pattern="[0-9]*" maxLength={6}
            autoFocus={Boolean(email) && !code} value={code} onChange={(e) => setCode(cleanCode(e.target.value))} error={attempted ? errors.code : ''}
            className="[&_input]:tracking-[0.35em]" />
        </fieldset>
        <Button type="submit" variant="accent" icon={MailCheck} className="w-full" loading={busy} disabled={busy}>{busy ? 'Verifying…' : 'Verify email'}</Button>
      </form>

      <section className="mt-6 border-t border-slate-200 pt-5" aria-labelledby="resend-heading">
        <h2 id="resend-heading" className="text-sm font-semibold text-slate-800">Didn't get the code?</h2>
        <p className="mt-1 text-sm text-slate-500">Check your spam folder, or ask for a new code. A new code replaces the old one.</p>
        <AuthErrorAlert alert={resendAlert} className="mt-3" />
        {!resendOpen ? (
          <Button type="button" variant="outline" icon={Send} className="mt-3 w-full" onClick={() => setResendOpen(true)}>Send a new code</Button>
        ) : (
          <div className="mt-3 space-y-3" aria-busy={resendBusy}>
            <CaptchaField captcha={captcha} disabled={resendBusy} error={resendAttempted && !captcha.answer.trim() ? 'Enter the characters shown in the picture.' : ''} />
            <Button type="button" variant="outline" icon={Send} className="w-full" onClick={onResend} loading={resendBusy} disabled={resendBusy || wait > 0}>
              {wait > 0 ? `You can ask again in ${wait} s` : resendBusy ? 'Sending…' : 'Send a new code'}
            </Button>
            {resendAttempted && errors.email && <p className="text-sm text-danger-600">Enter your email address above first.</p>}
          </div>
        )}
      </section>

      <p className="mt-6 text-center text-sm text-slate-600">
        No code? You can still <Link to={login.to} state={login.state} className="font-medium text-brand-600 hover:underline">log in</Link>
      </p>
    </Card>
  );
}
