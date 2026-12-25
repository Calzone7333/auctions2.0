import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Mail, Send } from 'lucide-react';
import { PATHS } from '@/config/site';
import { useAuthStatus } from '@/hooks/useAuthStatus';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { authService } from '@/services/authService';
import { validateEmail } from '@/utils/authValidation';
import { Button, Card, FormAlert, Input } from '@/components/ui';
import { AuthErrorAlert, FeatureUnavailable, describeAuthError } from '@/components/auth/AuthNotices';

export default function ForgotPassword() {
  useDocumentTitle('Forgot password');
  const { status } = useAuthStatus();
  const [email, setEmail] = useState('');
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [alert, setAlert] = useState(null);
  const [done, setDone] = useState(null);
  const error = validateEmail(email);

  const onSubmit = async (e) => {
    e.preventDefault();
    setAttempted(true);
    if (error || busy) return;
    setBusy(true); setAlert(null);
    try {
      const res = await authService.forgotPassword(email.trim());
      setDone(res?.data?.message ?? null);
    } catch (err) {
      setAlert(describeAuthError(err, { notDone: 'No reset email was sent.' }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="p-6 sm:p-8">
      <h1 className="text-2xl">Reset your password</h1>
      <p className="mt-1 text-sm text-slate-500">Enter the email address on your account and we'll send a link to choose a new password.</p>
      {done ? (
        <div className="mt-6 space-y-5">
          <FormAlert tone="success" title="Check your email">{done}</FormAlert>
          <Button to={PATHS.login} className="w-full">Back to login</Button>
        </div>
      ) : (
        <>
          {status?.passwordReset && !status.passwordReset.available && (
            <FeatureUnavailable className="mt-6" title="Password reset by email isn't available yet" feature={status.passwordReset} />
          )}
          <AuthErrorAlert alert={alert} className="mt-6" />
          <form className="mt-6 space-y-4" onSubmit={onSubmit} noValidate aria-busy={busy}>
            <Input label="Email address" name="email" type="email" icon={Mail} autoComplete="email" required inputMode="email" autoCapitalize="none" spellCheck={false} maxLength={254}
              value={email} onChange={(e) => setEmail(e.target.value)} error={attempted ? error : ''} disabled={busy} />
            <Button type="submit" variant="accent" icon={Send} className="w-full" loading={busy} disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</Button>
          </form>
        </>
      )}
      <p className="mt-6 text-center text-sm text-slate-600">
        Remembered it? <Link to={PATHS.login} className="font-medium text-brand-600 hover:underline">Log in</Link>
      </p>
    </Card>
  );
}
