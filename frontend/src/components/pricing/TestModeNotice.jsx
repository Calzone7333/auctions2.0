import { FormAlert } from '@/components/ui';

/** Shown wherever a payment in Razorpay Test Mode is made or displayed. */
export default function TestModeNotice({ className }) {
  return (
    <FormAlert tone="warning" title="TEST MODE" className={className}>
      No real money is charged. Use Razorpay&apos;s test cards or test UPI only, never your own card.
    </FormAlert>
  );
}
