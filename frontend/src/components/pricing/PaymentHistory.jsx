import { Link } from 'react-router-dom';
import { PATHS } from '@/config/site';
import { useAsync } from '@/hooks/useAsync';
import { paymentService } from '@/services/paymentService';
import { formatDate, formatINR } from '@/utils/format';
import { Badge, Card } from '@/components/ui';

const STATUS = { paid: ['success', 'Paid'], refunded: ['neutral', 'Refunded'], failed: ['danger', 'Failed'], pending: ['warning', 'Pending'] };

/** The member's own subscription payments. Nothing is shown while there are none or online payment is off. */
export default function PaymentHistory() {
  const { data } = useAsync(() => paymentService.orders().catch(() => []), []);
  if (!data?.length) return null;
  return (
    <section aria-labelledby="payment-history">
      <h2 id="payment-history" className="mb-4 text-lg">Your payments</h2>
      <Card>
        <ul className="divide-y divide-line">
          {data.map((o) => {
            const [tone, label] = STATUS[o.status] ?? STATUS.pending;
            return (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 text-sm">
                <div>
                  <Link to={`${PATHS.paymentResult}?order=${encodeURIComponent(o.id)}`} className="font-medium text-brand-700 hover:underline">{o.plan.name} plan</Link>
                  <p className="text-slate-500">
                    {formatDate(o.paidAt ?? o.createdAt)}
                    {o.status === 'paid' && o.accessStartsAt && ` · Premium ${formatDate(o.accessStartsAt)} – ${formatDate(o.accessEndsAt)}`}
                    {o.refundedAmount > 0 && ` · ${formatINR(o.refundedAmount / 100)} refunded`}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {o.mode === 'test' && <Badge tone="warning">Test</Badge>}
                  <Badge tone={tone}>{label}</Badge>
                  <span className="font-semibold tabular-nums">{formatINR(o.amount / 100)}</span>
                </div>
              </li>
            );
          })}
        </ul>
      </Card>
    </section>
  );
}
