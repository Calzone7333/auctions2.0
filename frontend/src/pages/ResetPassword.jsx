import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { KeyRound, LinkIcon } from 'lucide-react';
import { PATHS } from '@/config/site';
import { useAsync } from '@/hooks/useAsync';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { authService } from '@/services/authService';
import { validateConfirmPassword, validatePassword } from '@/utils/authValidation';
import { Button, Card, EmptyState, FormAlert, PasswordInput, PasswordStrengthMeter, Spinner } from '@/components/ui';
import { AuthErrorAlert, describeAuthError } from '@/components/auth/AuthNotices';

export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export default function ResetPassword() {
  useDocumentTitle('Choose a new password');
  const [sp] = useSearchParams();
  const token = sp.get('token') ?? '';
  const wellFormed = TOKEN_RE.test(token);
  const check = useAsync(() => (wellFormed ? authService.validateResetToken(token) : Promise.resolve(null)), [token]);
  const [values, setValues] = useState({ password: '', confirmPassword: '' });
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [alert, setAlert] = useState(null);
  const [done, setDone] = useState(null);

  const errors = { password: validatePassword(values.password, {}), confirmPassword: validateConfirmPassword(values.confirmPassword, values.password) };
  const set = (k) => (e) => setValues((v) => ({ ...v, [k]: e.target.value }));

  const onSubmit = async (e) => {
    e.preventDefault();
    setAttempted(true);
    if (errors.password || errors.confirmPassword || busy) return;
    setBusy(true); setAlert(null);
    try {
      const res = await authService.resetPassword({ token, ...values });
      setDone(res?.data?.message ?? 'Your password has been changed.');
      setValues({ password: '', confirmPassword: '' });
    } catch (err) {
      setAlert(describeAuthError(err, { notDone: 'Your password has not been changed.' }));
    } finally {
      setBusy(false);
    }
  };

  const invalidLink = (
    <EmptyState icon={LinkIcon} title="This reset link isn't valid" description="The link is incomplete, has expired or has already been used. Request a new one."
      action={<Button to={PATHS.forgotPassword}>Request a new link</Button>} />
  );

  let body;
  if (!wellFormed) body = invalidLink;
  else if (check.loading) body = <div className="py-10"><Spinner /></div>;
  else if (check.error) body = <AuthErrorAlert alert={describeAuthError(check.error, { notDone: 'Your password has not been changed.' })} />;
  else if (!check.data?.data?.valid) body = invalidLink;
  else if (done) {
    body = (
      <div className="space-y-5">
        <FormAlert tone="success" title="Password changed">{done}</FormAlert>
        <Button to={PATHS.login} className="w-full">Log in</Button>
      </div>
    );
  } else {
    body = (
      <>
        <AuthErrorAlert alert={alert} className="mb-4" />
        <form className="space-y-4" onSubmit={onSubmit} noValidate aria-busy={busy}>
          <fieldset disabled={busy} className="space-y-4">
            <PasswordInput label="New password" name="password" autoComplete="new-password" required value={values.password} onChange={set('password')} error={attempted ? errors.password : ''}>
              <PasswordStrengthMeter password={values.password} context={{}} />
            </PasswordInput>
            <PasswordInput label="Confirm new password" name="confirmPassword" autoComplete="new-password" required value={values.confirmPassword} onChange={set('confirmPassword')} error={attempted ? errors.confirmPassword : ''} />
          </fieldset>
          <Button type="submit" variant="accent" icon={KeyRound} className="w-full" loading={busy} disabled={busy}>{busy ? 'Saving…' : 'Change password'}</Button>
        </form>
      </>
    );
  }

  return (
    <Card className="p-6 sm:p-8">
      <h1 className="mb-1 text-2xl">Choose a new password</h1>
      <p className="mb-6 text-sm text-slate-500">After the change, every device signed in to your account is signed out.</p>
      {body}
      <p className="mt-6 text-center text-sm text-slate-600"><Link to={PATHS.login} className="font-medium text-brand-600 hover:underline">Back to login</Link></p>
    </Card>
  );
}
