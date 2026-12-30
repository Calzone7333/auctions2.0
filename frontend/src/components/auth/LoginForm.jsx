import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Mail, LogIn } from 'lucide-react';
import { PATHS } from '@/config/site';
import { useAuth } from '@/context/AuthContext';
import { validateEmail } from '@/utils/authValidation';
import { Button, Checkbox, Input, PasswordInput } from '@/components/ui';
import { AuthErrorAlert, describeAuthError } from './AuthNotices';
import CaptchaField, { useCaptcha } from './CaptchaField';

/** Email + password sign-in. Used by the Login page and the "Show more" sign-in dialog. */
/** disabled: true until the server reports sign-in available (fail closed; see featureAvailability). */
export default function LoginForm({ onSuccess, autoFocus = false, onNavigate, initialEmail = '', autoFocusPassword = false, disabled = false }) {
  const { login } = useAuth();
  const [values, setValues] = useState({ email: initialEmail, password: '', rememberMe: false });
  const [attempted, setAttempted] = useState(false);
  const [alert, setAlert] = useState(null);
  const [busy, setBusy] = useState(false);
  // Email + password + the security picture, exactly what the other Madras Auction application asks for. No code by email.
  const captcha = useCaptcha(!disabled);

  const errors = {
    email: validateEmail(values.email),
    password: values.password ? '' : 'Enter your password.',
    captcha: captcha.answer.trim() ? '' : 'Enter the characters shown in the picture.',
  };
  const set = (k) => (e) => setValues((v) => ({ ...v, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  const onSubmit = async (e) => {
    e.preventDefault();
    setAttempted(true);
    if (disabled || errors.email || errors.password || errors.captcha || !captcha.id || busy) return;
    setBusy(true); setAlert(null);
    try {
      await login({ email: values.email.trim(), password: values.password, rememberMe: values.rememberMe, ...captcha.payload() });
      onSuccess?.();
    } catch (err) {
      setAlert(describeAuthError(err, { notDone: "You haven't been signed in." }));
      setValues((v) => ({ ...v, password: '' }));
      setAttempted(false);
      captcha.reload(); // each picture is valid for one try
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <AuthErrorAlert alert={alert} className="mb-4" />
      <form className="space-y-4" onSubmit={onSubmit} noValidate aria-busy={busy}>
        <fieldset disabled={busy || disabled} className="space-y-4">
          <Input label="Email address" name="email" type="email" icon={Mail} autoComplete="email" required inputMode="email" autoCapitalize="none" spellCheck={false} maxLength={254}
            autoFocus={autoFocus} value={values.email} onChange={set('email')} error={attempted ? errors.email : ''} />
          <PasswordInput label="Password" name="password" autoComplete="current-password" required autoFocus={autoFocusPassword} value={values.password} onChange={set('password')} error={attempted ? errors.password : ''} />
          <CaptchaField captcha={captcha} disabled={busy || disabled} error={attempted ? errors.captcha : ''} />
          <div className="flex items-center justify-between gap-3">
            <Checkbox name="rememberMe" checked={values.rememberMe} onChange={set('rememberMe')}>Keep me signed in</Checkbox>
            <Link to={PATHS.forgotPassword} onClick={onNavigate} className="shrink-0 text-sm font-medium text-brand-600 hover:underline">Forgot password?</Link>
          </div>
        </fieldset>
        <Button type="submit" variant="accent" icon={LogIn} className="w-full" loading={busy} disabled={busy || disabled}>{busy ? 'Signing in…' : 'Log in'}</Button>
      </form>
    </>
  );
}
