import { useSearchParams } from 'react-router-dom';
import { Heart } from 'lucide-react';
import { PATHS } from '@/config/site';
import { useAsync } from '@/hooks/useAsync';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useSavedAuctions } from '@/hooks/useSavedAuctions';
import { meService } from '@/services/authService';
import { formatCount } from '@/utils/format';
import { Button, EmptyState, FormAlert, Pagination } from '@/components/ui';
import AuctionGrid from '@/components/auction/AuctionGrid';
import { describeApiError } from '@/components/ui/ErrorState';

const PAGE_SIZE = 12;

export default function Saved() {
  useDocumentTitle('Saved properties');
  const [sp, setSp] = useSearchParams();
  const page = Math.max(1, Number.parseInt(sp.get('page') ?? '1', 10) || 1);
  const list = useAsync(() => meService.saved({ page, limit: PAGE_SIZE }), [page]);
  const { isSaved, error: toggleError } = useSavedAuctions();
  const meta = list.data?.meta;
  // Cards removed with the heart disappear straight away (the server already confirmed the removal).
  const items = list.data?.data?.filter((a) => isSaved(a.id));

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl">Saved properties</h2>
        <p className="text-sm text-slate-500">{meta ? `${formatCount(meta.total)} saved. Tap the heart to remove one.` : 'Properties you have saved.'}</p>
      </div>
      {toggleError && <FormAlert title="That change wasn't saved">{describeApiError(toggleError).description}</FormAlert>}
      <AuctionGrid auctions={items} loading={list.loading} error={list.error} onRetry={list.reload} skeletons={6}
        empty={<EmptyState icon={Heart} title="No saved properties" description="Save listings you're interested in and they'll appear here." action={<Button to={PATHS.auctions}>Browse auctions</Button>} />} />
      {meta && meta.totalPages > 1 && !list.loading && (
        <Pagination page={meta.page} totalPages={meta.totalPages} onChange={(p) => setSp(p === 1 ? {} : { page: String(p) })} />
      )}
    </div>
  );
}
