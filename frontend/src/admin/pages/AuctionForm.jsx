import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Save } from 'lucide-react';
import { Button, Checkbox, Input, useToast } from '@/components/ui';
import { formatINR } from '@/utils/format';
import { adminService } from '../services/adminService';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { useWriteAccess } from '../context/AdminSessionContext';
import { ADMIN_PATHS } from '../config';
import { AdminError, BackLink, DetailList, LoadingBlock, PageHeader, Panel } from '../components/feedback';
import { ChangeList, SaveDialogs, TextArea, WriteStatus, useSaveFlow } from '../components/forms';
import { MediaUpload } from '../components/MediaUpload';

/**
 * Add and Edit an auction (table `auctions`). One field per column the server accepts
 * (backend/src/admin/admin.write.schemas.js); id, property ID, created/updated and the creator are set by the server.
 */
export const LABELS = {
  title: 'Title', propertyType: 'Property type', area: 'Area', facing: 'Facing', ownership: 'Ownership', possession: 'Possession',
  description: 'Description', city: 'City', locality: 'Locality', location: 'Address / location',
  reservePrice: 'Reserve price (₹)', emdAmount: 'EMD (₹)', bidIncrement: 'Bid increment (₹)',
  auctionDate: 'Auction starts', auctionEndDate: 'Auction ends', emdLastDate: 'EMD last date', inspectionDate: 'Inspection date',
  bankName: 'Bank', bankContactDetails: 'Bank contact details', contactOfficer: 'Contact officer', contactNumber: 'Contact number',
  borrowerName: 'Borrower name', imageUrl: 'Main image link', noticeUrl: 'Sale notice link', listed: 'Visible on the public site',
};
const KEYS = Object.keys(LABELS);
const REQUIRED = ['title', 'propertyType', 'city', 'bankName', 'reservePrice', 'auctionDate'];
const EMPTY = Object.fromEntries(KEYS.map((k) => [k, k === 'listed' ? false : '']));
const fromRecord = (values) => Object.fromEntries(KEYS.map((k) => [k, k === 'listed' ? values.listed === true : values[k] ?? '']));

const MONEY = /^\d{1,12}(\.\d{1,2})?$/;
const UPLOAD = /^\/uploads\/[A-Za-z0-9._~()%+-]+\.([A-Za-z0-9]+)$/;
const EXT = { imageUrl: ['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif'], noticeUrl: ['pdf', 'jpg', 'jpeg', 'png', 'webp'] };
const todayIST = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const num = (s) => Number(String(s).replace(/,/g, ''));
const RULES = [
  { fields: ['emdAmount', 'reservePrice'], field: 'emdAmount', ok: (v) => num(v.emdAmount) <= num(v.reservePrice), issue: 'EMD can’t be more than the reserve price.' },
  { fields: ['bidIncrement', 'reservePrice'], field: 'bidIncrement', ok: (v) => num(v.bidIncrement) <= num(v.reservePrice), issue: 'The bid increment can’t be more than the reserve price.' },
  { fields: ['auctionEndDate', 'auctionDate'], field: 'auctionEndDate', ok: (v) => v.auctionEndDate >= v.auctionDate, issue: 'Must be on or after the auction start.' },
  { fields: ['emdLastDate', 'auctionDate'], field: 'emdLastDate', ok: (v) => v.emdLastDate <= v.auctionDate, issue: 'Must be on or before the auction date.' },
  { fields: ['inspectionDate', 'auctionDate'], field: 'inspectionDate', ok: (v) => v.inspectionDate <= v.auctionDate, issue: 'Must be on or before the auction date.' },
];

/**
 * The same checks the server makes. Cross-field rules apply when adding, or when an edit touches one of their fields,
 * so a record that already breaks a rule can still have other fields corrected.
 */
export function validateAuction(v, { creating = true, changed = KEYS, today = todayIST() } = {}) {
  const e = {};
  for (const k of REQUIRED) if (!String(v[k]).trim()) e[k] = 'Required.';
  if (!e.title && v.title.trim().length < 5) e.title = 'Use at least 5 characters.';
  for (const k of ['title', 'propertyType', 'area', 'facing', 'ownership', 'possession', 'locality', 'location', 'contactOfficer', 'borrowerName']) {
    if (String(v[k]).length > 255) e[k] = 'Use at most 255 characters.';
  }
  if (v.bankName.length > 120) e.bankName = 'Use at most 120 characters.';
  if (v.city.length > 80) e.city = 'Use at most 80 characters.';
  if (v.description.length > 20_000) e.description = 'Use at most 20,000 characters.';
  for (const k of ['reservePrice', 'emdAmount', 'bidIncrement']) {
    const s = String(v[k]).trim().replace(/,/g, '');
    if (!s) continue;
    if (!MONEY.test(s)) e[k] = 'Enter an amount in rupees, up to 2 decimals.';
    else if (!(Number(s) > 0)) e[k] = 'Enter an amount above zero.';
    else if (Number(s) > 1e11) e[k] = 'That is above ₹10,000 Cr. Check the amount.';
  }
  for (const k of ['imageUrl', 'noticeUrl']) {
    const s = String(v[k]).trim();
    if (!s) continue;
    const ext = (UPLOAD.exec(s)?.[1] ?? (/^https:\/\/[^\s/]+\/\S+\.([A-Za-z0-9]+)$/.exec(s)?.[1]))?.toLowerCase();
    if (!ext || !EXT[k].includes(ext)) e[k] = `Use a /uploads/… path or an https link ending in .${EXT[k].join(', .')}.`;
  }
  if (v.contactNumber && !/^[0-9+()\-\s,/]{6,100}$/.test(v.contactNumber.trim())) e.contactNumber = 'Use digits, spaces and + ( ) - , / only.';
  for (const r of RULES) {
    if (!creating && !r.fields.some((f) => changed.includes(f))) continue;
    if (r.fields.some((f) => !String(v[f]).trim() || e[f])) continue;
    if (!r.ok(v)) e[r.field] = r.issue;
  }
  if (creating && v.auctionDate && !e.auctionDate && v.auctionDate.slice(0, 10) < today) e.auctionDate = 'The auction date can’t be in the past.';
  return e;
}

export default function AuctionForm() {
  const { id } = useParams();
  const editing = Boolean(id);
  const { data: rec, error, loading, reload } = useAdminQuery(() => (editing ? adminService.auctionRecord(id) : Promise.resolve(null)), [id]);
  const back = editing ? ADMIN_PATHS.auction(id) : ADMIN_PATHS.auctions;

  if (editing && loading) return <><BackLink to={back}>Auction</BackLink><LoadingBlock rows={8} /></>;
  if (editing && error) return <><BackLink to={back}>Auction</BackLink><AdminError error={error} onRetry={reload} /></>;
  // Keyed by record version: after a reload the form starts again from the latest stored values.
  return <FormBody key={rec ? `${rec.id}:${rec.version}` : 'new'} rec={rec} editing={editing} back={back} onReload={reload} />;
}

function FormBody({ rec, editing, back, onReload }) {
  const navigate = useNavigate();
  const toast = useToast();
  const access = useWriteAccess();
  const save = useSaveFlow();
  const [original] = useState(() => (rec ? fromRecord(rec.values) : EMPTY));
  const [v, setV] = useState(original);
  const [touched, setTouched] = useState(false);

  const changed = editing ? KEYS.filter((k) => v[k] !== original[k]) : KEYS;
  const errors = validateAuction(v, { creating: !editing, changed });
  const shown = { ...(touched ? errors : {}), ...save.fieldErrors };
  const count = Object.keys(errors).length;
  const set = (k) => (e) => setV((p) => ({ ...p, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const field = (k, props = {}) => ({ value: v[k], onChange: set(k), error: shown[k], label: LABELS[k], required: REQUIRED.includes(k), ...props });

  const submit = (e) => {
    e.preventDefault();
    setTouched(true);
    if (count || !access.canWrite || (editing && !changed.length)) return;
    if (editing) {
      const changes = Object.fromEntries(changed.map((k) => [k, v[k]]));
      save.ask(() => adminService.updateAuction(rec.id, rec.version, changes), {
        onSuccess: (res) => {
          const n = res?.data?.changed?.length ?? 0;
          toast.success(n ? `Saved ${n} change${n === 1 ? '' : 's'} to auction #${rec.id}.` : 'Nothing needed saving.');
          navigate(ADMIN_PATHS.auction(rec.id));
        },
      });
    } else {
      const values = Object.fromEntries(KEYS.filter((k) => k === 'listed' || String(v[k]).trim() !== '').map((k) => [k, v[k]]));
      save.ask(() => adminService.createAuction(values), {
        onSuccess: (res) => {
          toast.success(`Auction #${res.data.id} created${res.data.values?.listed ? ' and listed' : ' (unlisted)'}.`);
          navigate(ADMIN_PATHS.auction(res.data.id));
        },
      });
    }
  };

  const confirmItems = editing
    ? changed.map((k) => ({ key: k, from: original[k], to: v[k] }))
    : [{ key: 'title', to: v.title }, { key: 'bankName', to: v.bankName }, { key: 'reservePrice', to: v.reservePrice ? formatINR(num(v.reservePrice)) : '' }, { key: 'listed', to: v.listed }];
  const publicNote = v.listed ? 'It will be visible on the public site, and in any other application that reads the same database.' : 'It stays unlisted: hidden from the public site until it is published.';

  return (
    <>
      <BackLink to={back}>{editing ? 'Back to the auction' : 'All auctions'}</BackLink>
      <PageHeader
        title={editing ? `Edit: ${rec.values.title || `auction #${rec.id}`}` : 'New auction'}
        crumbs={[{ label: 'Auctions', to: ADMIN_PATHS.auctions }, ...(editing ? [{ label: `#${rec.id}`, to: back }] : [])]}
        description={editing ? `Auction #${rec.id} · Property ID ${rec.propertyId ?? '—'} · loaded from the database` : 'Adds a row to the auctions table'}
      />
      <WriteStatus access={access} />
      <SaveDialogs save={save} onReload={onReload} confirmLabel={editing ? 'Save changes' : 'Create auction'}
        title={editing ? `Save ${changed.length} change${changed.length === 1 ? '' : 's'}?` : 'Create this auction?'}
        message={editing ? `Auction #${rec.id} is updated in the database.${original.listed || v.listed ? ' Listed auctions show the change on the public site.' : ''}` : publicNote}>
        <ChangeList changes={confirmItems} labels={LABELS} />
      </SaveDialogs>

      <form noValidate onSubmit={submit} className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Panel title="Property">
            <div className="grid gap-4 sm:grid-cols-2">
              <Input className="sm:col-span-2" maxLength={255} {...field('title')} />
              <Input maxLength={255} {...field('propertyType')} hint="As written in the bank's notice, e.g. Residential Flat" />
              <Input maxLength={255} {...field('area')} hint="e.g. 1,200 sq ft" />
              <Input maxLength={255} {...field('possession')} hint="e.g. Physical, Symbolic" />
              <Input maxLength={255} {...field('ownership')} hint="e.g. Freehold" />
              <Input maxLength={255} {...field('facing')} />
              <TextArea className="sm:col-span-2" rows={5} maxLength={20000} {...field('description')} />
            </div>
          </Panel>
          <Panel title="Location">
            <div className="grid gap-4 sm:grid-cols-2">
              <Input maxLength={80} {...field('city')} />
              <Input maxLength={255} {...field('locality')} />
              <Input className="sm:col-span-2" maxLength={255} {...field('location')} />
            </div>
          </Panel>
          <Panel title="Auction">
            <div className="grid gap-4 sm:grid-cols-3">
              <Input inputMode="decimal" {...field('reservePrice')} hint={v.reservePrice && !errors.reservePrice ? formatINR(num(v.reservePrice)) : 'In rupees'} />
              <Input inputMode="decimal" {...field('emdAmount')} hint={v.emdAmount && !errors.emdAmount ? formatINR(num(v.emdAmount)) : undefined} />
              <Input inputMode="decimal" {...field('bidIncrement')} hint={v.bidIncrement && !errors.bidIncrement ? formatINR(num(v.bidIncrement)) : undefined} />
              <Input type="datetime-local" {...field('auctionDate')} />
              <Input type="datetime-local" {...field('auctionEndDate')} />
              <Input type="datetime-local" {...field('emdLastDate')} />
              <Input type="datetime-local" {...field('inspectionDate')} />
            </div>
            <p className="mt-3 text-xs text-slate-500">Dates and times are Indian Standard Time.</p>
          </Panel>
          <Panel title="Images and notice" description="Upload a file, or link one already on the media server. Uploaded files are kept only when you save.">
            <div className="grid gap-5">
              <div className="space-y-2">
                <Input maxLength={500} {...field('imageUrl')} placeholder="/uploads/photo.jpg" hint="A /uploads/… path, or an https link on the media host" />
                <MediaUpload kind="images" onUploaded={(url) => setV((p) => ({ ...p, imageUrl: url }))} />
              </div>
              <div className="space-y-2">
                <Input maxLength={500} {...field('noticeUrl')} placeholder="/uploads/sale-notice.pdf" hint="PDF or image of the bank's sale notice" />
                <MediaUpload kind="notices" onUploaded={(url) => setV((p) => ({ ...p, noticeUrl: url }))} />
              </div>
            </div>
            {editing && <p className="mt-3 text-xs text-slate-500">More photos and notices are managed on the auction page.</p>}
          </Panel>
        </div>

        <div className="space-y-6">
          <Panel title="Bank">
            <div className="space-y-4">
              <Input maxLength={120} {...field('bankName')} />
              <Input maxLength={255} {...field('contactOfficer')} />
              <Input maxLength={100} inputMode="tel" {...field('contactNumber')} />
              <TextArea maxLength={2000} {...field('bankContactDetails')} hint="Public visibility follows the site setting" />
              <Input maxLength={255} {...field('borrowerName')} hint="As printed in the sale notice" />
            </div>
          </Panel>
          <Panel title="Publishing">
            <Checkbox checked={v.listed} onChange={set('listed')}>{LABELS.listed}</Checkbox>
            <p className="mt-2 text-xs text-slate-500">{editing ? 'Unlisting hides an auction without deleting it. Deleting is not available.' : 'New auctions start unlisted unless you tick this.'}</p>
          </Panel>
          <Panel title="Record" description="Set by the system">
            <DetailList items={editing ? [
              { label: 'Auction ID', value: rec.id }, { label: 'Property ID', value: rec.propertyId },
              { label: 'Created', value: rec.createdAt }, { label: 'Last updated', value: rec.updatedAt },
            ] : [
              { label: 'Auction ID', value: 'Assigned on save' }, { label: 'Property ID', value: 'Generated on save' },
              { label: 'Created by', value: 'Your admin account' },
            ]} />
          </Panel>
          <Panel title={editing ? 'Changes' : 'Save'}>
            {editing && (changed.length
              ? <ul className="mb-4 space-y-1 text-sm">{changed.map((k) => <li key={k}><span className="font-medium">{LABELS[k]}</span> <span className="text-slate-500">changed</span></li>)}</ul>
              : <p className="mb-4 text-sm text-slate-500">No changes yet.</p>)}
            {touched && count > 0 && <p role="alert" className="mb-3 text-sm text-danger-600">{count} field{count === 1 ? ' needs' : 's need'} attention.</p>}
            <Button type="submit" variant="accent" icon={Save} className="w-full" disabled={!access.canWrite || (editing && !changed.length)}
              title={access.canWrite ? undefined : access.reason}>
              {editing ? 'Save changes' : 'Create auction'}
            </Button>
            {!access.canWrite && <button type="button" onClick={() => setTouched(true)} className="mt-2 w-full text-center text-sm text-brand-700 hover:underline">Check the form</button>}
          </Panel>
        </div>
      </form>
    </>
  );
}
