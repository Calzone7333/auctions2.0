import { Newspaper, Pencil, Plus, Star, Trash2 } from 'lucide-react';
import { Badge, Button, EmptyState } from '@/components/ui';
import { ADMIN_PATHS } from '../config';
import { formatCount, formatDate } from '@/utils/format';
import { adminService } from '../services/adminService';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { useUrlState } from '../hooks/useUrlState';
import { AdminError, PageHeader, RefreshButton } from '../components/feedback';
import { StatCard } from '../components/charts';
import { DataTable, TableFooter } from '../components/data';
import { PreviewActionButton } from '../components/preview';

const columns = [
  { key: 'title', header: 'Title', render: (b) => <span className="font-medium text-brand-950">{b.title ?? 'Untitled'}</span> },
  { key: 'author', header: 'Author', hideBelow: 'sm', render: (b) => b.author ?? '—' },
  { key: 'category', header: 'Category', hideBelow: 'md', render: (b) => b.category ?? '—' },
  { key: 'featured', header: 'Featured', render: (b) => (b.featured ? <Badge tone="accent">Featured</Badge> : '—') },
  { key: 'created', header: 'Published', hideBelow: 'sm', className: 'whitespace-nowrap', render: (b) => (b.createdAt ? formatDate(b.createdAt) : '—') },
  {
    key: 'actions', header: <span className="sr-only">Actions</span>, align: 'right',
    render: (b) => (
      <div className="flex justify-end gap-1">
        <Button size="sm" variant="ghost" icon={Pencil} to={ADMIN_PATHS.blogEdit(b.id)} aria-label={`Edit ${b.title ?? 'post'}`}>Edit</Button>
        <PreviewActionButton icon={Trash2} variant="ghost" reason="Deleting is not available in the admin panel.">Delete</PreviewActionButton>
      </div>
    ),
  },
];

/** Blog posts in the `blogs` table (GET /api/admin/blogs). Add and Edit go to BlogForm; there is no delete. Empty as of 25 Dec 2026. */
export default function Blogs() {
  const [s, update] = useUrlState({ page: '1', limit: '25' });
  const { data, meta, error, loading, reload } = useAdminQuery(() => adminService.blogs(s), [s.page, s.limit]);
  return (
    <>
      <PageHeader title="Blogs" description="Posts stored in the blogs table"
        actions={<><RefreshButton onClick={reload} loading={loading && Boolean(data)} /><Button size="sm" variant="accent" icon={Plus} to={ADMIN_PATHS.blogNew}>New post</Button></>} />
      {error ? <AdminError error={error} onRetry={reload} /> : (
        <>
          <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard loading={loading} icon={Newspaper} label="Posts" value={formatCount(meta?.total)} />
            <StatCard loading={loading} icon={Star} tone="accent" label="Featured" value={formatCount(meta?.featured)} />
          </div>
          <DataTable caption="Blog posts" columns={columns} rows={data ?? []} loading={loading}
            empty={<EmptyState icon={Newspaper} title="No blog posts yet" description="The blogs table exists in the database but has no rows yet." />} />
          <TableFooter meta={meta} onPage={(page) => update({ page })} onLimit={(limit) => update({ limit })} />
        </>
      )}
    </>
  );
}
