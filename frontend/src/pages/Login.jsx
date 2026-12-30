import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { featureAvailability, SIGN_IN_STATUS_ERROR_MESSAGE, useAuthStatus } from '@/hooks/useAuthStatus';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { Button, Card, FormAlert } from '@/components/ui';
import { FeatureUnavailable } from '@/components/auth/AuthNotices';
import LoginForm from '@/components/auth/LoginForm';
import { clearReturn, registerPath, safeNext, safeNextParam, storedReturn } from '@/utils/authRedirect';

export { safeNext };

export default function Login() {
  useDocumentTitle('Log in');
  const [sp] = useSearchParams();
  const { state } = useLocation();
  // ?next= wins; otherwise the auction a visitor was reading before registering (set by the "Show more" dialog).
  const next = safeNext(sp.get('next') ?? storedReturn());
  const { isAuthenticated } = useAuth();
  const { status, loading: statusLoading, reload: reloadStatus } = useAuthStatus();
  // The form is enabled only when the server confirms sign-in is available (fail closed).
  const signIn = featureAvailability(status, 'signIn', statusLoading);
  const navigate = useNavigate();
  const prefillEmail = typeof state?.prefillEmail === 'string' ? state.prefillEmail : '';

  if (isAuthenticated) return <Navigate to={next} replace />;

  return (
    <Card className="p-6 sm:p-8">
      <h1 className="text-2xl">Welcome back</h1>
      <p className="mt-1 text-sm text-slate-500">Log in to see full property details, your saved properties and your account.</p>
      {state?.verified === true && (
        <FormAlert tone="success" title="Email verified" className="mt-6">
          Log in with {prefillEmail ? <strong className="break-all">{prefillEmail}</strong> : 'your email'} and your password.
        </FormAlert>
      )}
      {state?.registered === true && (
        <FormAlert tone="success" title="Account created" className="mt-6">
          Log in with {prefillEmail ? <strong className="break-all">{prefillEmail}</strong> : 'your email'} and the password you just chose.
        </FormAlert>
      )}
      {signIn === 'checking' && (
        <FormAlert tone="info" className="mt-6"><p data-testid="signin-checking">Checking sign-in availability…</p></FormAlert>
      )}
      {signIn === 'error' && (
        <FormAlert tone="warning" className="mt-6">
          <p data-testid="signin-status-error">{SIGN_IN_STATUS_ERROR_MESSAGE}</p>
          <Button type="button" variant="outline" size="sm" className="mt-2" onClick={reloadStatus}>Try again</Button>
        </FormAlert>
      )}
      {signIn === 'unavailable' && (
        <FeatureUnavailable className="mt-6" title="Sign-in isn't available yet" feature={status.signIn} consequence="You can still browse every listing without an account." />
      )}
      {sp.get('changed') === '1' && (
        <FormAlert tone="success" title="Password changed" className="mt-6">You've been signed out everywhere. Log in with your new password.</FormAlert>
      )}
      <div className="mt-6">
        <LoginForm disabled={signIn !== 'available'} initialEmail={prefillEmail} autoFocusPassword={!!prefillEmail} onSuccess={() => { clearReturn(); navigate(next, { replace: true }); }} />
      </div>
      <p className="mt-6 text-center text-sm text-slate-600">
        New here? <Link to={registerPath(safeNextParam(sp.get('next')))} className="font-medium text-brand-600 hover:underline">Create an account</Link>
      </p>
    </Card>
  );
}
