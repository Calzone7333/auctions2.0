import { useParams } from 'react-router-dom';
import { Eye, EyeOff, ExternalLink, FileText, Image as ImageIcon, Pencil, Trash2, Video } from 'lucide-react';
import { Button, useToast } from '@/components/ui';
import { formatAuctionDate, formatDateTime, formatINR } from '@/utils/format';
import { PATHS } from '@/config/site';
import { adminService } from '../services/adminService';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { ADMIN_PATHS } from '../config';
import { AdminError, BackLink, DetailList, LoadingBlock, PageHeader, Panel, useBackTo } from '../components/feedback';
import { AuctionStatusBadge, ListedBadge } from '../components/badges';
import { PreviewActionButton } from '../components/preview';
import { useWriteAccess } from '../context/AdminSessionContext';
import { MediaManager } from '../components/MediaManager';
import { SaveDialogs, useSaveFlow } from '../components/forms';

const DOC_ICONS = { image: ImageIcon, pdf: FileText, video: Video };
const CATEGORY_NAMES = { apartments: 'Apartments & Flats', houses: 'Houses & Villas', land: 'Land & Plots', commercial: 'Commercial Spaces', industrial: 'Industrial & Warehousing', agricultural: 'Agricultural Land', vehicles: 'Vehicles & Machinery', other: 'Other' };

export default function AuctionDetails() {
  const { id } = useParams();
  const { data: a, error, loading, reload } = useAdminQuery(() => adminService.auction(id), [id]);
  // The stored record (raw links + edit version) for publish/unpublish and the image/notice links.
  const record = useAdminQuery(() => adminService.auctionRecord(id), [id]);
  const backTo = useBackTo(ADMIN_PATHS.auctions);
  const access = useWriteAccess();
  const toast = useToast();
  const publish = useSaveFlow();
  const refresh = () => { reload(); record.reload(); };

  if (loading) return <><BackLink to={ADMIN_PATHS.auctions}>All auctions</BackLink><LoadingBlock rows={8} /></>;
  if (error) return <><BackLink to={ADMIN_PATHS.auctions}>All auctions</BackLink><AdminError error={error} onRetry={reload} /></>;

  return (
    <>
      <BackLink to={ADMIN_PATHS.auctions}>All auctions</BackLink>
      <PageHeader
        title={a.title}
        crumbs={[{ label: 'Auctions', to: backTo }]}
        description={`Auction #${a.id} · Property ID ${a.propertyId ?? '—'}`}
        actions={<>
          <AuctionStatusBadge status={a.status} /><ListedBadge listed={a.listed} />
          {a.listed && <Button size="sm" variant="outline" icon={ExternalLink} href={PATHS.property(a.id)} target="_blank" rel="noopener noreferrer">View on public site</Button>}
        </>}
      />

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Panel title="Auction">
            <DetailList items={[
              { label: 'Reserve price', value: formatINR(a.reservePrice) },
              { label: 'EMD', value: formatINR(a.emdAmount) },
              { label: 'Bid increment', value: a.bidIncrement != null ? formatINR(a.bidIncrement) : null },
              { label: 'Auction date', value: formatAuctionDate(a.auctionDate, a.auctionTimeKnown) },
              { label: 'Auction ends', value: a.auctionEndDate ? formatAuctionDate(a.auctionEndDate, true) : null },
              { label: 'EMD last date', value: a.emdLastDate ? formatAuctionDate(a.emdLastDate, a.emdLastTimeKnown) : null },
              { label: 'Inspection date', value: a.inspectionDate ? formatAuctionDate(a.inspectionDate, true) : null },
              { label: 'Status', value: <AuctionStatusBadge status={a.status} /> },
            ]} />
          </Panel>

          <Panel title="Property">
            <DetailList items={[
              { label: 'Category', value: CATEGORY_NAMES[a.category] ?? a.category },
              { label: 'Property type (as recorded)', value: a.propertyType },
              { label: 'Area', value: a.area },
              { label: 'Possession', value: a.possession ? a.possession[0].toUpperCase() + a.possession.slice(1) : null },
              { label: 'Locality', value: a.locality },
              { label: 'City', value: a.city },
              { label: 'Location', value: a.location, wide: true },
              { label: 'Description', value: a.description && <span className="whitespace-pre-line">{a.description}</span>, wide: true },
            ]} />
          </Panel>

          <Panel title="Images" description={a.gallery?.length ? `${a.gallery.length} image${a.gallery.length === 1 ? '' : 's'}` : 'No photo for this listing (generic placeholders are hidden)'}>
            {a.gallery?.length ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {a.gallery.map((src) => (
                  <a key={src} href={src} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
                    <img src={src} alt={`Photo of ${a.title}`} loading="lazy" className="aspect-[4/3] w-full object-cover" />
                  </a>
                ))}
              </div>
            ) : <p className="text-sm text-slate-500">No images.</p>}
          </Panel>

          {record.error ? <AdminError error={record.error} onRetry={record.reload} />
            : record.data ? <MediaManager record={record.data} onSaved={refresh} /> : <LoadingBlock rows={3} />}
        </div>

        <div className="space-y-6">
          <Panel title="Bank">
            <DetailList items={[
              { label: 'Bank', value: a.bankName ?? 'Not recorded', wide: true },
              { label: 'Contact details (staff view)', value: a.bankContactDetails && <span className="whitespace-pre-line">{a.bankContactDetails}</span>, wide: true },
            ]} />
          </Panel>

          <Panel title="Documents" description="Sale notices and attachments">
            {a.documents?.length ? (
              <ul className="space-y-2">
                {a.documents.map((d, i) => {
                  const Icon = DOC_ICONS[d.type] ?? FileText;
                  return (
                    <li key={d.url}>
                      <a href={d.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm text-brand-700 hover:bg-brand-50">
                        <Icon className="size-4 shrink-0" /><span className="truncate">{`${{ image: 'Notice image', pdf: 'Notice PDF', video: 'Video' }[d.type] ?? 'Document'} ${i + 1}`}</span><ExternalLink className="ml-auto size-3.5 shrink-0" />
                      </a>
                    </li>
                  );
                })}
              </ul>
            ) : <p className="text-sm text-slate-500">No documents.</p>}
          </Panel>

          <Panel title="Record">
            <DetailList items={[
              { label: 'Auction ID', value: a.id },
              { label: 'Property ID', value: a.propertyId },
              { label: 'Visible on public site', value: a.listed ? 'Yes' : 'No (unlisted)' },
              { label: 'Created', value: a.createdAt ? formatDateTime(a.createdAt) : null },
              { label: 'Last updated', value: a.updatedAt ? formatDateTime(a.updatedAt) : null },
            ]} />
          </Panel>

          <Panel title="Actions" description={access.canWrite ? 'Changes are saved to the database' : access.reason}>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" icon={Pencil} to={ADMIN_PATHS.auctionEdit(a.id)}>Edit</Button>
              <Button size="sm" variant="outline" icon={a.listed ? EyeOff : Eye} disabled={!access.canWrite || !record.data} title={access.reason ?? undefined}
                onClick={() => publish.ask(() => adminService.updateAuction(a.id, record.data.version, { listed: !a.listed }), {
                  onSuccess: () => { toast.success(a.listed ? `Auction #${a.id} is now unlisted.` : `Auction #${a.id} is now listed.`); refresh(); },
                })}>
                {a.listed ? 'Unpublish' : 'Publish'}
              </Button>
              <PreviewActionButton icon={Trash2} reason="Deleting is not available in the admin panel. Unpublish to hide an auction.">Delete</PreviewActionButton>
            </div>
            <p className="mt-3 text-xs text-slate-500">Deleting is permanently off. Unpublishing hides an auction from the public site and keeps the record.</p>
          </Panel>
        </div>
      </div>

      <SaveDialogs save={publish} onReload={refresh} confirmLabel={a.listed ? 'Unpublish' : 'Publish'}
        title={a.listed ? 'Unpublish this auction?' : 'Publish this auction?'}
        message={a.listed
          ? 'It disappears from the public site on the next page load. The record and its links are kept.'
          : 'It appears on the public site on the next page load, and in any other application that reads the same database.'} />
    </>
  );
}
