import { Landmark } from 'lucide-react';
import DirectoryPage from '@/components/content/DirectoryPage';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';

export default function Banks() {
  useDocumentTitle('Banks');
  return (
    <DirectoryPage
      kind="banks" param="bank" icon={Landmark}
      noun={{ singular: 'bank', plural: 'banks' }}
      title="Auctions by bank"
      description="Banks and financial institutions with listings on AuctionHub, with the number of active listings for each. Each auction is run by the bank named in it."
      crumbs={[{ label: 'Banks' }]}
      missingNote="Their auction records don't name the bank in a structured field (it may appear only in the notice text), so they can't be grouped by bank. They still appear in All auctions and in search."
    />
  );
}
