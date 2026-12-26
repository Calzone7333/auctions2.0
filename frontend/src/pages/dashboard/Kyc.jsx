import { ShieldAlert, FileCheck2, IdCard, Home, Camera, PenTool } from 'lucide-react';
import { useAsync } from '@/hooks/useAsync';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { meService } from '@/services/authService';
import { Card, ErrorState, FormAlert, Skeleton } from '@/components/ui';
import { Callout } from '@/components/content/Content';

const TYPICAL = [
  { icon: IdCard, title: 'PAN card', text: 'Usually mandatory for bidders.' },
  { icon: Home, title: 'Proof of address', text: 'For example Aadhaar, passport, voter ID or a utility bill.' },
  { icon: Camera, title: 'Photograph', text: 'A recent passport-size photo, if the portal asks for one.' },
  { icon: PenTool, title: 'Digital signature certificate', text: 'Many e-auction portals require a class 3 DSC to bid.' },
];

/** GET /api/me/kyc answers 503 KYC_UNAVAILABLE: no secure document storage has been approved. Nothing is uploaded here. */
export default function Kyc() {
  useDocumentTitle('Identity verification');
  const { error, loading, reload } = useAsync(() => meService.kyc(), []);
  const unavailable = error?.status === 503 || error?.code === 'KYC_UNAVAILABLE';

  return (
    <div className="space-y-6">
      <div><h2 className="text-xl">Identity verification (KYC)</h2><p className="text-sm text-slate-500">What identity checks apply, and where they happen.</p></div>
      {loading ? <Skeleton className="h-24" /> : unavailable ? (
        <FormAlert tone="warning" title="Identity verification isn't available on Madras Auction yet">
          {error.message} You don't need to verify your identity with Madras Auction to browse or save properties.
        </FormAlert>
      ) : error ? <ErrorState error={error} onRetry={reload} /> : (
        <FormAlert tone="info" title="Identity verification">The server reported no KYC requirement for your account.</FormAlert>
      )}
      <Card className="p-6 sm:p-8">
        <h3 className="flex items-center gap-2 text-lg"><FileCheck2 className="size-5 text-accent-500" />KYC for taking part in an auction</h3>
        <p className="mt-2 text-sm text-slate-600">To bid, you complete KYC with the bank or its e-auction service provider, on the portal named in the sale notice. Documents commonly asked for include:</p>
        <ul className="mt-5 grid gap-4 sm:grid-cols-2">
          {TYPICAL.map(({ icon: Icon, title, text }) => (
            <li key={title} className="flex gap-3 rounded-lg bg-slate-50 p-4">
              <Icon className="mt-0.5 size-5 shrink-0 text-brand-600" />
              <div><p className="font-medium text-brand-950">{title}</p><p className="text-sm text-slate-600">{text}</p></div>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-xs text-slate-500">The exact list is set by each bank. Always follow the sale notice.</p>
      </Card>
      <Callout tone="warning" title="Protect your documents">
        <span className="flex gap-2"><ShieldAlert className="mt-0.5 size-4 shrink-0" />Upload identity documents only on the bank's official e-auction portal. Madras Auction will never ask you to email or message your PAN, Aadhaar or bank details.</span>
      </Callout>
    </div>
  );
}
