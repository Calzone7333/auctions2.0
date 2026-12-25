import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Save } from 'lucide-react';
import { Button, Checkbox, Input, useToast } from '@/components/ui';
import { adminService } from '../services/adminService';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { useWriteAccess } from '../context/AdminSessionContext';
import { ADMIN_PATHS } from '../config';
import { AdminError, BackLink, DetailList, LoadingBlock, PageHeader, Panel } from '../components/feedback';
import { ChangeList, SaveDialogs, TextArea, WriteStatus, useSaveFlow } from '../components/forms';

/** Add and Edit a post (table `blogs`). id, created_at and read_time are set by the server. */
export const BLOG_LABELS = {
  title: 'Title', content: 'Content', excerpt: 'Excerpt', author: 'Author', category: 'Category', imageUrl: 'Cover image link', isFeatured: 'Featured post',
};
const KEYS = Object.keys(BLOG_LABELS);
const EMPTY = { title: '', content: '', excerpt: '', author: '', category: '', imageUrl: '', isFeatured: false };
const fromRecord = (v) => Object.fromEntries(KEYS.map((k) => [k, k === 'isFeatured' ? v.isFeatured === true : v[k] ?? '']));
const words = (s) => s.trim().split(/\s+/).filter(Boolean).length;

export function validateBlog(v) {
  const e = {};
  if (v.title.trim().length < 5) e.title = v.title.trim() ? 'Use at least 5 characters.' : 'Required.';
  else if (v.title.length > 255) e.title = 'Use at most 255 characters.';
  if (!v.content.trim()) e.content = 'Required.';
  else if (new Blob([v.content]).size > 65_000) e.content = 'The post is too long for the database (64 KB).';
  if (v.excerpt.length > 500) e.excerpt = 'Use at most 500 characters.';
  for (const k of ['author', 'category']) if (v[k].length > 255) e[k] = 'Use at most 255 characters.';
  const img = v.imageUrl.trim();
  if (img && (img.length > 255 || !/^(\/uploads\/[A-Za-z0-9._~()%+-]+|https:\/\/[^\s/]+\/\S+)\.(jpg|jpeg|png|webp|avif|gif)$/i.test(img))) {
    e.imageUrl = 'Use a /uploads/… path or an https image link (at most 255 characters).';
  }
  return e;
}

export default function BlogForm() {
  const { id } = useParams();
  const editing = Boolean(id);
  const { data: rec, error, loading, reload } = useAdminQuery(() => (editing ? adminService.blog(id) : Promise.resolve(null)), [id]);
  if (editing && loading) return <><BackLink to={ADMIN_PATHS.blogs}>All posts</BackLink><LoadingBlock rows={6} /></>;
  if (editing && error) return <><BackLink to={ADMIN_PATHS.blogs}>All posts</BackLink><AdminError error={error} onRetry={reload} /></>;
  return <BlogBody key={rec ? `${rec.id}:${rec.version}` : 'new'} rec={rec} editing={editing} onReload={reload} />;
}

function BlogBody({ rec, editing, onReload }) {
  const navigate = useNavigate();
  const toast = useToast();
  const access = useWriteAccess();
  const save = useSaveFlow();
  const [original] = useState(() => (rec ? fromRecord(rec.values) : EMPTY));
  const [v, setV] = useState(original);
  const [touched, setTouched] = useState(false);
  const errors = validateBlog(v);
  const shown = { ...(touched ? errors : {}), ...save.fieldErrors };
  const changed = editing ? KEYS.filter((k) => v[k] !== original[k]) : KEYS;
  const count = Object.keys(errors).length;
  const set = (k) => (e) => setV((p) => ({ ...p, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const field = (k, props = {}) => ({ value: v[k], onChange: set(k), error: shown[k], label: BLOG_LABELS[k], ...props });
  const minutes = Math.max(1, Math.round(words(v.content) / 200));

  const submit = (e) => {
    e.preventDefault();
    setTouched(true);
    if (count || !access.canWrite || (editing && !changed.length)) return;
    if (editing) {
      save.ask(() => adminService.updateBlog(rec.id, rec.version, Object.fromEntries(changed.map((k) => [k, v[k]]))), {
        onSuccess: () => { toast.success(`Saved post #${rec.id}.`); navigate(ADMIN_PATHS.blogs); },
      });
    } else {
      const values = Object.fromEntries(KEYS.filter((k) => k === 'isFeatured' || v[k].trim() !== '').map((k) => [k, v[k]]));
      save.ask(() => adminService.createBlog(values), {
        onSuccess: (res) => { toast.success(`Post #${res.data.id} published.`); navigate(ADMIN_PATHS.blogs); },
      });
    }
  };

  return (
    <>
      <BackLink to={ADMIN_PATHS.blogs}>All posts</BackLink>
      <PageHeader title={editing ? `Edit: ${rec.values.title}` : 'New post'} crumbs={[{ label: 'Blogs', to: ADMIN_PATHS.blogs }]}
        description={editing ? `Post #${rec.id} · loaded from the database` : 'Adds a row to the blogs table'} />
      <WriteStatus access={access} />
      <SaveDialogs save={save} onReload={onReload} confirmLabel={editing ? 'Save changes' : 'Publish post'}
        title={editing ? `Save ${changed.length} change${changed.length === 1 ? '' : 's'}?` : 'Publish this post?'}
        message="The blogs table has no draft setting, so a saved post is live wherever posts are shown, including any other application that reads the same database.">
        <ChangeList labels={BLOG_LABELS} changes={editing
          ? changed.map((k) => ({ key: k, from: original[k], to: v[k] }))
          : [{ key: 'title', to: v.title }, { key: 'author', to: v.author }, { key: 'isFeatured', to: v.isFeatured }]} />
      </SaveDialogs>

      <form noValidate onSubmit={submit} className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Panel title="Post">
            <div className="space-y-4">
              <Input maxLength={255} required {...field('title')} />
              <TextArea rows={14} required {...field('content')} hint={`${words(v.content).toLocaleString('en-IN')} words · about ${minutes} min read`} />
              <TextArea rows={3} maxLength={500} {...field('excerpt')} hint="Short summary for lists (optional)" />
            </div>
          </Panel>
        </div>
        <div className="space-y-6">
          <Panel title="Details">
            <div className="space-y-4">
              <Input maxLength={255} {...field('author')} />
              <Input maxLength={255} {...field('category')} hint="e.g. Guides" />
              <Input maxLength={255} {...field('imageUrl')} placeholder="/uploads/cover.jpg" />
              <Checkbox checked={v.isFeatured} onChange={set('isFeatured')}>{BLOG_LABELS.isFeatured}</Checkbox>
            </div>
          </Panel>
          <Panel title="Record" description="Set by the system">
            <DetailList items={editing
              ? [{ label: 'Post ID', value: rec.id }, { label: 'Created', value: rec.createdAt }, { label: 'Read time (stored)', value: rec.readTime }]
              : [{ label: 'Post ID', value: 'Assigned on save' }, { label: 'Read time', value: `${minutes} min read` }]} />
          </Panel>
          <Panel title={editing ? 'Changes' : 'Save'}>
            {editing && <p className="mb-4 text-sm text-slate-500">{changed.length ? `${changed.length} field${changed.length === 1 ? '' : 's'} changed` : 'No changes yet.'}</p>}
            {touched && count > 0 && <p role="alert" className="mb-3 text-sm text-danger-600">{count} field{count === 1 ? ' needs' : 's need'} attention.</p>}
            <Button type="submit" variant="accent" icon={Save} className="w-full" disabled={!access.canWrite || (editing && !changed.length)} title={access.reason ?? undefined}>
              {editing ? 'Save changes' : 'Publish post'}
            </Button>
            {!access.canWrite && <button type="button" onClick={() => setTouched(true)} className="mt-2 w-full text-center text-sm text-brand-700 hover:underline">Check the form</button>}
          </Panel>
        </div>
      </form>
    </>
  );
}
