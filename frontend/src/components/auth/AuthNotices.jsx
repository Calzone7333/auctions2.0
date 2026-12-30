import FormAlert from '@/components/ui/FormAlert';

/**
 * The technical setup list (setting names, accounts, migrations) is for developers only. A production build never shows
 * it, even if a server sends one: import.meta.env.DEV is the constant false there, so this branch is dropped.
 */
export const devDetails = (items) => (import.meta.env.DEV && Array.isArray(items) ? items : []);

/** "Not available yet" notice for an account feature, listing what it waits for (development builds only). */
export function FeatureUnavailable({ title, feature, consequence, className }) {
  const waiting = devDetails(feature?.waitingFor);
  return (
    <FormAlert tone="warning" title={title} className={className}>
      {waiting.length ? (
        <>
          <p>This is switched off until these are in place:</p>
          {/* Setting names such as AUTH_SHARED_ACCOUNTS_APPROVED are one long word: let them wrap inside the box. */}
          <ul className="mt-1 list-disc space-y-0.5 pl-5 [overflow-wrap:anywhere]">{waiting.map((w) => <li key={w}>{w}</li>)}</ul>
        </>
      ) : <p>This feature hasn't been switched on yet.</p>}
      {consequence && <p className="mt-1">{consequence}</p>}
    </FormAlert>
  );
}

/** Turns an auth API error into { title, body, list? } for a FormAlert. */
export function describeAuthError(err, { notDone } = {}) {
  const tail = notDone ? ` ${notDone}` : '';
  if (err?.network) return { tone: 'error', title: "Can't reach the Madras Auction server", body: `Check your connection and try again.${tail}` };
  const prereq = devDetails((err?.details ?? []).filter((d) => d.field === 'prerequisite').map((d) => d.issue));
  switch (err?.status) {
    // INVALID_CREDENTIALS: the server's message carries the attempt count ("Attempt 2 of 5"), as in the other application.
    case 401: return { tone: 'error', title: err.code === 'INVALID_CREDENTIALS' ? 'Incorrect email or password' : 'Please sign in again', body: err.message || 'Check your details and try again.' };
    case 403:
      return { tone: 'error', title: err.code === 'ACCOUNT_LOCKED' ? 'Account temporarily locked' : err.code === 'ACCOUNT_DISABLED' ? 'Account disabled' : "That request wasn't allowed", body: err.message };
    case 404: return { tone: 'warning', title: 'Not available', body: `This service isn't enabled on the server.${tail}` };
    case 429: return { tone: 'error', title: 'Too many attempts', body: err.message || 'Please wait a few minutes and try again.' };
    case 503: return { tone: 'warning', title: "This isn't available yet", body: prereq.length ? null : `${err.message}${tail}`, list: prereq.length ? prereq : null, outro: notDone };
    case 400:
      if (err.code === 'CAPTCHA_INVALID') return { tone: 'error', title: "The security characters didn't match", body: 'A new picture is shown. Type its characters and try again.' };
      return { tone: 'error', title: 'Please check your details', body: (err.details ?? []).length ? null : err.message };
    default: return { tone: 'error', title: 'Something went wrong', body: `Please try again later.${tail}` };
  }
}

export function AuthErrorAlert({ alert, className }) {
  if (!alert) return null;
  return (
    <FormAlert tone={alert.tone} title={alert.title} className={className}>
      {alert.body}
      {alert.list && (
        <>
          <p>It's switched off until these are in place:</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 [overflow-wrap:anywhere]">{alert.list.map((i) => <li key={i}>{i}</li>)}</ul>
          {alert.outro && <p className="mt-1">{alert.outro}</p>}
        </>
      )}
    </FormAlert>
  );
}
