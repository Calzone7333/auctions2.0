import { Link, useLocation } from 'react-router-dom';
import { LockOpen } from 'lucide-react';
import { PATHS } from '@/config/site';
import { featureAvailability, SIGN_IN_STATUS_ERROR_MESSAGE, useAuthStatus } from '@/hooks/useAuthStatus';
import { Button, FormAlert, Modal, Spinner } from '@/components/ui';
import { RETURN_KEY, rememberReturn } from '@/utils/authRedirect';
import LoginForm from './LoginForm';
import { FeatureUnavailable } from './AuthNotices';

// Kept for existing imports; the key lives in utils/authRedirect.js.
export { RETURN_KEY };

/**
 * Modal sign-in shown by "Show more" on a property page. Sign-in happens in place; the page unlocks
 * itself when the session changes. When sign-in isn't switched on yet, it says so instead of showing a form.
 * Following "Create one free" or "Forgot password?" remembers this page so Login brings the visitor back.
 */
export default function LoginDialog({ open, onClose, lockedLabels = [] }) {
  const { pathname, search } = useLocation();
  const { status, loading, reload } = useAuthStatus();
  // Show the form only when the server confirms sign-in is available (fail closed).
  const signIn = featureAvailability(status, 'signIn', loading);
  const remember = () => rememberReturn(pathname + search);

  return (
    <Modal open={open} onClose={onClose} icon={LockOpen} title="Log in to see the full details"
      description={lockedLabels.length > 0 ? `Includes ${lockedLabels.join(', ')}.` : undefined}>
      {signIn === 'checking' ? <Spinner /> : signIn === 'unavailable' ? (
        <FeatureUnavailable title="Sign-in isn't available yet" feature={status.signIn} consequence="Full details will open here once accounts are switched on." />
      ) : signIn === 'error' ? (
        <FormAlert tone="warning">
          <p data-testid="signin-status-error">{SIGN_IN_STATUS_ERROR_MESSAGE}</p>
          <Button type="button" variant="outline" size="sm" className="mt-2" onClick={reload}>Try again</Button>
        </FormAlert>
      ) : (
        <LoginForm autoFocus onSuccess={onClose} onNavigate={remember} />
      )}
      <p className="mt-6 text-center text-sm text-slate-600">
        No account? <Link to={PATHS.register} onClick={remember} className="font-medium text-brand-600 hover:underline">Create one free</Link>
      </p>
    </Modal>
  );
}
