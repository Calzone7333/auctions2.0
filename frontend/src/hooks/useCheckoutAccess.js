import { useEffect, useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { paymentService } from '@/services/paymentService';

/**
 * May this visitor buy now? → { enabled, checking, testMode }.
 * Open to everyone: yes. In test mode with named testers (checkout.restricted) the backend answers per account; everyone
 * else keeps seeing "coming soon". The backend checks again when an order is made, so this only decides what is shown.
 * @param detail also ask when checkout is open, to know whether it is test mode (the Checkout page's notice)
 */
export function useCheckoutAccess(checkout, { detail = false } = {}) {
  const { isAuthenticated, user } = useAuth();
  const restricted = Boolean(checkout?.restricted);
  const ask = isAuthenticated && (restricted || (detail && checkout?.enabled));
  const [answer, setAnswer] = useState(null);
  useEffect(() => {
    if (!ask) { setAnswer(null); return undefined; }
    let on = true;
    paymentService.access().then((a) => { if (on) setAnswer(a ?? {}); }).catch(() => { if (on) setAnswer({}); });
    return () => { on = false; };
  }, [ask, user?.id]);
  return {
    enabled: restricted ? isAuthenticated && answer?.allowed === true : Boolean(checkout?.enabled),
    checking: ask && restricted && answer === null,
    testMode: answer?.mode === 'test',
  };
}
