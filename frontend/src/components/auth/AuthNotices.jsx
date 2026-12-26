import FormAlert from '@/components/ui/FormAlert';

/** "Not available yet" notice for an account feature, listing what it waits for (development only). */
export function FeatureUnavailable({ title, feature, consequence, className }) {
  const waiting = feature?.waitingFor ?? [];
  return (
    <FormAlert tone="warning" title={title} className={className}>
      {waiting.length ? (
        <>
          <p>This is switched off until these are in place:</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">{waiting.map((w) => <li key={w}>{w}</li>)}</ul>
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
  const prereq = (err?.details ?? []).filter((d) => d.field === 'prerequisite').map((d) => d.issue);
  switch (err?.status) {
    case 401: return { tone: 'error', title: err.code === 'INVALID_CREDENTIALS' ? 'Incorrect email or password' : 'Please sign in again', body: err.code === 'INVALID_CREDENTIALS' ? 'Check your details and try again.' : err.message };
    case 403: return { tone: 'error', title: err.code === 'ACCOUNT_LOCKED' ? 'Account temporarily locked' : err.code === 'ACCOUNT_DISABLED' ? 'Account disabled' : "That request wasn't allowed", body: err.message };
    case 404: return { tone: 'warning', title: 'Not available', body: `This service isn't enabled on the server.${tail}` };
    case 429: return { tone: 'error', title: 'Too many attempts', body: err.message || 'Please wait a few minutes and try again.' };
    case 503: return { tone: 'warning', title: "This isn't available yet", body: prereq.length ? null : `${err.message}${tail}`, list: prereq.length ? prereq : null, outro: notDone };
    case 400: return { tone: 'error', title: 'Please check your details', body: (err.details ?? []).length ? null : err.message };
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
          <ul className="mt-1 list-disc space-y-0.5 pl-5">{alert.list.map((i) => <li key={i}>{i}</li>)}</ul>
          {alert.outro && <p className="mt-1">{alert.outro}</p>}
        </>
      )}
    </FormAlert>
  );
}
