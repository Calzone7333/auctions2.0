import { useState } from 'react';
import { ExternalLink, Pencil, Plus } from 'lucide-react';
import { Button, Input, useToast } from '@/components/ui';
import { adminService } from '../services/adminService';
import { useWriteAccess } from '../context/AdminSessionContext';
import { Panel } from './feedback';
import { ChangeList, SaveDialogs, useSaveFlow } from './forms';
import { MediaUpload } from './MediaUpload';

const KINDS = {
  images: { title: 'Image links', singular: 'image', table: 'auction_images', ext: ['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif'], placeholder: '/uploads/photo.jpg' },
  notices: { title: 'Notice links', singular: 'notice', table: 'auction_notices', ext: ['pdf', 'jpg', 'jpeg', 'png', 'webp'], placeholder: '/uploads/sale-notice.pdf' },
};
export const checkMediaLink = (kind, s) => {
  const v = s.trim();
  if (!v) return 'Enter a link.';
  const ext = (/^\/uploads\/[A-Za-z0-9._~()%+-]+\.([A-Za-z0-9]+)$/.exec(v)?.[1] ?? /^https:\/\/[^\s/]+\/\S+\.([A-Za-z0-9]+)$/.exec(v)?.[1])?.toLowerCase();
  return ext && KINDS[kind].ext.includes(ext) ? null : `Use a /uploads/… path or an https link ending in .${KINDS[kind].ext.join(', .')}.`;
};

/**
 * The rows of auction_images / auction_notices for one auction, as stored. Add a link, or change one.
 * Rows have no id of their own, so a change names the current link; if the auction's main image/notice is that link,
 * the server moves it too. There is no remove: deleting is not available.
 */
export function MediaManager({ record, onSaved }) {
  return (
    <div className="space-y-6">
      {Object.keys(KINDS).map((kind) => <MediaList key={kind} kind={kind} id={record.id} links={record[kind]} main={record.values[kind === 'images' ? 'imageUrl' : 'noticeUrl']} onSaved={onSaved} />)}
    </div>
  );
}

function MediaList({ kind, id, links, main, onSaved }) {
  const k = KINDS[kind];
  const access = useWriteAccess();
  const toast = useToast();
  const save = useSaveFlow();
  const [editing, setEditing] = useState(null); // { from, to } | { from: null, to } for a new link
  const [touched, setTouched] = useState(false);
  const error = editing && touched ? (save.fieldErrors.url ?? save.fieldErrors.to ?? checkMediaLink(kind, editing.to)) : null;

  const start = (from) => { setEditing({ from, to: from ?? '' }); setTouched(false); save.clearError(); };
  const submit = (e) => {
    e.preventDefault();
    setTouched(true);
    if (checkMediaLink(kind, editing.to) || editing.to.trim() === editing.from) return;
    const { from } = editing; const to = editing.to.trim();
    save.ask(() => (from == null ? adminService.addMedia(id, kind, to) : adminService.updateMedia(id, kind, from, to)), {
      onSuccess: () => {
        toast.success(from == null ? `Added a ${k.singular} link to auction #${id}.` : `Changed the ${k.singular} link on auction #${id}.`);
        setEditing(null);
        onSaved?.();
      },
    });
  };

  return (
    <Panel title={k.title} description={`${links.length} row${links.length === 1 ? '' : 's'} in ${k.table}`}
      actions={<Button size="sm" variant="outline" icon={Plus} onClick={() => start(null)} disabled={!access.canWrite} title={access.reason ?? undefined}>Add link</Button>}>
      <SaveDialogs save={save} onReload={onSaved} confirmLabel={editing?.from == null ? 'Add link' : 'Change link'}
        title={editing?.from == null ? `Add this ${k.singular} link?` : `Change this ${k.singular} link?`}
        message={editing?.from != null && editing.from === main ? 'This is also the auction’s main link, so the auction is updated too.' : `Saved to ${k.table}.`}>
        <ChangeList changes={[{ key: 'url', from: editing?.from ?? undefined, to: editing?.to }]} labels={{ url: 'Link' }} />
      </SaveDialogs>
      {links.length ? (
        <ul className="space-y-2">
          {links.map((u) => (
            <li key={u} className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm">
              <a href={u} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate text-brand-700 hover:underline" title={u}>{u}</a>
              {u === main && <span className="shrink-0 rounded bg-brand-50 px-1.5 py-0.5 text-xs text-brand-700">Main</span>}
              <ExternalLink className="size-3.5 shrink-0 text-slate-400" aria-hidden />
              <Button size="sm" variant="ghost" icon={Pencil} onClick={() => start(u)} disabled={!access.canWrite} title={access.reason ?? undefined} aria-label={`Change link ${u}`}>Change</Button>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-slate-500">No rows.</p>}
      {editing && (
        <form noValidate onSubmit={submit} className="mt-4 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
          <Input label={editing.from == null ? `New ${k.singular} link` : `Change to`} value={editing.to} placeholder={k.placeholder} maxLength={500}
            onChange={(e) => setEditing((p) => ({ ...p, to: e.target.value }))} error={error ?? undefined} required />
          <MediaUpload kind={kind} onUploaded={(url) => setEditing((p) => ({ ...p, to: url }))} />
          <div className="flex gap-2">
            <Button type="submit" size="sm" variant="accent">{editing.from == null ? 'Add' : 'Change'}</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
          </div>
        </form>
      )}
    </Panel>
  );
}
