import { useState } from 'react';
import { FileText, ImageOff, Images, Upload, FileX2, Trash2, Image as ImageIcon, ListTree } from 'lucide-react';
import { Badge, Button, Modal } from '@/components/ui';
import { formatCount } from '@/utils/format';
import { adminService } from '../services/adminService';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { useUrlState } from '../hooks/useUrlState';
import { ADMIN_PATHS } from '../config';
import { AdminError, PageHeader, RecordLink, RefreshButton } from '../components/feedback';
import { MiniTable, StatCard } from '../components/charts';
import { DataTable, FilterBar, FilterSelect, SearchInput, TableFooter } from '../components/data';
import { AuctionStatusBadge, ListedBadge } from '../components/badges';
import { PreviewActionButton } from '../components/preview';

const DEFAULTS = { page: '1', limit: '25', q: '', has: 'all', listed: 'all' };
const FILTER_KEYS = ['q', 'has', 'listed'];
const HAS = [
  { value: 'all', label: 'All auctions' },
  { value: 'gallery', label: 'With gallery images' },
  { value: 'notices', label: 'With notice files' },
  { value: 'noPhoto', label: 'Without a photo' },
  { value: 'noNotice', label: 'Without a sale notice' },
  { value: 'none', label: 'Neither photo nor notice' },
];

const columns = [
  {
    key: 'thumb', header: <span className="sr-only">Photo</span>,
    render: (a) => (a.thumbnail
      ? <img src={a.thumbnail} alt="" loading="lazy" className="size-12 rounded-md border border-slate-200 object-cover" />
      : <span className="grid size-12 place-items-center rounded-md border border-dashed border-slate-300 text-slate-400"><ImageOff className="size-4" aria-hidden /></span>),
  },
  {
    key: 'title', header: 'Auction', className: 'min-w-56',
    render: (a) => (
      <div className="min-w-0">
        <RecordLink to={ADMIN_PATHS.auction(a.id)} className="block max-w-80 truncate font-medium text-brand-950 hover:text-brand-700">{a.title}</RecordLink>
        <p className="truncate text-xs text-slate-500">#{a.id}{a.bankName ? ` · ${a.bankName}` : ''}{a.city ? ` · ${a.city}` : ''}</p>
      </div>
    ),
  },
  {
    key: 'photo', header: 'Main photo', className: 'whitespace-nowrap',
    render: (a) => (a.mainImage ? <Badge tone="success">Own photo</Badge> : a.placeholderImage ? <Badge tone="neutral">Generic placeholder</Badge> : <span className="text-slate-500">None</span>),
  },
  { key: 'gallery', header: 'Gallery', align: 'right', render: (a) => formatCount(a.galleryImages) },
  {
    key: 'notice', header: 'Sale notice', className: 'whitespace-nowrap',
    render: (a) => (a.noticeFiles ? `${formatCount(a.noticeFiles)} file${a.noticeFiles === 1 ? '' : 's'}` : a.noticeColumn ? 'Link on record' : <span className="text-slate-500">None</span>),
  },
  { key: 'status', header: 'Status', className: 'min-w-32', render: (a) => <div className="flex flex-wrap gap-1"><AuctionStatusBadge status={a.status} /><ListedBadge listed={a.listed} /></div> },
];

/**
 * Auction images and sale notices, read-only (GET /api/admin/media*). Sources: auctions.image_url / notice_url and the
 * auction_images / auction_notices tables. Files live on the media host; this panel can't upload or delete them.
 */
export default function Media() {
  const { data: m, error, loading, reload } = useAdminQuery(() => adminService.mediaSummary(), []);
  const ownPhoto = m ? m.mainImage - m.placeholderImage : null;
  return (
    <>
      <PageHeader title="Images & notices" description="Photos and sale-notice links attached to auctions. Add or change links on each auction's page; the files themselves live on the media host."
        actions={<>
          <RefreshButton iconOnly onClick={reload} loading={loading && Boolean(m)} />
          <PreviewActionButton icon={Upload} reason="Uploading files isn't available: files are stored on the media host. Add links on an auction's page.">Upload files</PreviewActionButton>
          <PreviewActionButton icon={Trash2} reason="Deleting is not available in the admin panel.">Remove</PreviewActionButton>
        </>} />

      {error ? <AdminError error={error} onRetry={reload} /> : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard loading={loading} icon={ImageIcon} tone="success" label="Own main photo" value={formatCount(ownPhoto)} hint={m ? `${formatCount(m.placeholderImage)} more use a generic placeholder` : ' '} />
            <StatCard loading={loading} icon={Images} label="With gallery images" value={formatCount(m?.withGallery)} hint={m ? `${formatCount(m.imageFiles)} image records` : ' '} />
            <StatCard loading={loading} icon={FileText} label="With notice files" value={formatCount(m?.withNoticeFiles)} hint={m ? `${formatCount(m.noticeFiles)} files · ${formatCount(m.noticeColumn)} have a notice link on the record` : ' '} />
            <StatCard loading={loading} icon={FileX2} tone="muted" label="Without a photo" value={formatCount(m?.withoutPhoto)} hint={m ? `${formatCount(m.withoutNotice)} have no sale notice` : ' '} />
          </div>
          <NoticeTypes loading={loading} summary={m} />
          {/* Full content width: the table scrolls inside its own box (sideways and, with a sticky header, downwards). */}
          <div className="mt-6 min-w-0">
            <MediaTable />
          </div>
        </>
      )}
    </>
  );
}

/**
 * Notice file extensions and their counts (m.noticeTypes from GET /api/admin/media/summary), listed in a popup.
 * Header-only card (same card classes as Panel): title, subtitle and the View Details button.
 */
function NoticeTypes({ loading, summary: m }) {
  const [open, setOpen] = useState(false);
  const types = m?.noticeTypes ?? [];
  const listed = types.reduce((sum, t) => sum + t.count, 0); // share of the files listed here, for the percentage column only
  const rows = types.map((t) => ({ type: t.type.toUpperCase(), count: t.count, share: listed ? (t.count / listed) * 100 : 0 }));
  return (
    <section className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-card border border-slate-200/80 bg-white px-5 py-4 shadow-card">
      <div>
        <h2 className="text-base">Notice file types</h2>
        <p className="mt-0.5 text-xs text-slate-500">By file extension</p>
      </div>
      <Button variant="outline" size="sm" icon={ListTree} onClick={() => setOpen(true)} disabled={loading || !types.length}
        title={!loading && !types.length ? 'No notice files recorded yet' : undefined}>View Details</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Notice File Types" icon={FileText}
        description={`${formatCount(types.length)} file type${types.length === 1 ? '' : 's'} · ${formatCount(m?.noticeFiles)} notice files in total`}>
        <MiniTable rows={rows} columns={[
          { key: 'type', header: 'File extension' },
          { key: 'count', header: 'Files', align: 'right', format: formatCount },
          { key: 'share', header: 'Share', align: 'right', format: (v) => <SharePercent value={v} /> },
        ]} />
      </Modal>
    </section>
  );
}

/** Percentage with a small bar (the admin chart colour, brand-500); the number is always shown as text. */
function SharePercent({ value }) {
  const text = value > 0 && value < 0.1 ? '<0.1%' : `${value.toFixed(1)}%`;
  return (
    <span className="inline-flex items-center justify-end gap-2">
      <span aria-hidden className="hidden h-1.5 w-16 rounded-full bg-slate-100 sm:block">
        <span className="block h-1.5 rounded-full bg-brand-500" style={{ width: `${Math.max(value, value > 0 ? 2 : 0)}%` }} />
      </span>
      <span className="w-12 tabular-nums">{text}</span>
    </span>
  );
}

function MediaTable() {
  const [s, update, reset] = useUrlState(DEFAULTS);
  const { data, meta, error, loading, reload } = useAdminQuery(() => adminService.media(s), [JSON.stringify(s)]);
  return (
    <>
      <FilterBar onReset={reset} active={FILTER_KEYS.filter((k) => s[k] !== DEFAULTS[k]).length}>
        <SearchInput className="sm:col-span-2" label="Search auctions" placeholder="Title, bank, city or ID" minLength={2} value={s.q} onChange={(q) => update({ q })} />
        <FilterSelect className="sm:col-span-2" label="Media" value={s.has} onChange={(has) => update({ has })} options={HAS} />
        <FilterSelect className="sm:col-span-2" label="Visibility" value={s.listed} onChange={(listed) => update({ listed })}
          options={[{ value: 'all', label: 'Listed and unlisted' }, { value: 'active', label: 'Listed' }, { value: 'inactive', label: 'Unlisted' }]} />
      </FilterBar>
      <DataTable caption="Auction media" columns={columns} rows={data ?? []} loading={loading} error={error} onRetry={reload} stickyHeader />
      <TableFooter meta={meta} onPage={(page) => update({ page })} onLimit={(limit) => update({ limit })} />
    </>
  );
}
