import { useState } from 'react';
import { Check, KeyRound, Minus, ShieldCheck, UserPlus } from 'lucide-react';
import { EmptyState, Input, Modal, Select } from '@/components/ui';
import { useAdminSession, useDevPreview } from '../context/AdminSessionContext';
import { adminService } from '../services/adminService';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { PageHeader, Panel } from '../components/feedback';
import { AdminRoleBadge } from '../components/badges';
import { PreviewActionButton, PreviewBadge, PreviewNotice } from '../components/preview';

/**
 * What each role can do, as the server enforces it (backend/src/admin/admin.routes.js: ADMIN_ROLES, WRITE_ROLES,
 * PRICING_ROLES). Editing also needs its own approval switch; nothing can be deleted by any role.
 * Keep this in step with the routes: it describes them, it does not grant anything.
 */
const ROLES = ['VIEWER', 'ADMIN', 'SUPER_ADMIN'];
const MATRIX = [
  ['View the dashboard, auctions, media, banks, categories and reports', [1, 1, 1]],
  ['View subscription and payment summaries', [1, 1, 1]],
  ['Add, edit, publish and unpublish auctions, with their images and notices', [0, 1, 1], 'Only while auction and blog editing is approved'],
  ['Add and edit blog posts', [0, 1, 1], 'Only while auction and blog editing is approved'],
  ['Create and edit pricing plans', [0, 0, 1], 'Only while pricing editing is approved'],
  ['Delete auctions, blogs, plans or accounts', [0, 0, 0], 'Not available to any role'],
  ["Change a customer's account, plan or payment", [0, 0, 0], 'Not available in the admin panel'],
  ['Create admin accounts, reset passwords, unlock accounts', [0, 0, 0], 'Server command line only (provision-admin.js)'],
];

/**
 * Admin accounts: a PREVIEW. Accounts will live in `auctionhub_admins` (migration 002, prepared, not run) and are
 * created only by the owner's provisioning script until admin management is approved. No account data is invented here.
 */
export default function AdminAccounts() {
  const session = useAdminSession();
  const devPreview = useDevPreview();
  const { data: settings } = useAdminQuery(() => adminService.settings(), []);
  const tableExists = settings?.adminAccounts?.tableExists;
  const [adding, setAdding] = useState(false);

  return (
    <>
      <PageHeader title="Admin accounts" description="Who can use the admin panel, and what each role may do."
        actions={<><PreviewBadge /><PreviewActionButton icon={UserPlus} variant="accent">Add administrator</PreviewActionButton></>} />
      <PreviewNotice title="Admin management: coming after approval">
        Admin accounts are kept apart from customer accounts, in their own table. The first super administrator is created once
        by the site owner on the private setup page; any further account is created on the server. Nothing here creates, changes
        or deletes an account.
      </PreviewNotice>

      <div className="grid gap-6 xl:grid-cols-3">
        <Panel className="xl:col-span-2" title="Administrators" bodyClassName="p-0">
          {devPreview || !session?.admin?.id ? (
            <div className="p-5">
              <EmptyState icon={ShieldCheck} title="No administrator accounts yet"
                description={tableExists === false
                  ? 'The admin account table (auctionhub_admins) hasn\'t been created: migration 002 is waiting for approval.'
                  : 'No administrator account can be listed here yet.'} />
              <div className="mt-4 flex justify-center"><PreviewButtonOpen onOpen={() => setAdding(true)} /></div>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              <li className="flex items-center justify-between gap-3 px-5 py-3">
                <div className="min-w-0">
                  <p className="truncate font-medium text-brand-950">{session.admin.fullName}</p>
                  <p className="truncate text-xs text-slate-500">{session.admin.email} · you</p>
                </div>
                <AdminRoleBadge role={session.admin.role} />
              </li>
              <li className="px-5 py-3 text-xs text-slate-500">Listing other administrators is coming with admin management.</li>
            </ul>
          )}
        </Panel>

        <Panel title="Account rules">
          <ul className="space-y-2 text-sm text-slate-600">
            <li>No public admin registration: the first super administrator is created once on the private setup page, which then closes for good.</li>
            <li>Further accounts are created on the server and start with a temporary password that must be changed at first sign-in.</li>
            <li>A forgotten password or a lock-out is fixed on the server&apos;s command line; there is no reset by email or web page.</li>
            <li>Accounts are disabled, never deleted, so the record of who did what stays intact.</li>
            <li className="flex gap-1.5"><KeyRound className="mt-0.5 size-4 shrink-0 text-slate-400" />Sign-in is email and password, with lock-out after repeated failures.</li>
          </ul>
        </Panel>
      </div>

      <Panel className="mt-6" title="Role permissions" description="Checked by the server on every request. Editing also needs its approval switch to be on." bodyClassName="p-0">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <caption className="sr-only">Permissions per admin role</caption>
            <thead className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-500 uppercase">
              <tr><th scope="col" className="px-4 py-3">Permission</th>{ROLES.map((r) => <th key={r} scope="col" className="px-4 py-3 text-center"><AdminRoleBadge role={r} /></th>)}<th scope="col" className="px-4 py-3">Condition</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {MATRIX.map(([label, allowed, note]) => (
                <tr key={label}>
                  <th scope="row" className="px-4 py-2.5 font-normal text-slate-700">{label}</th>
                  {allowed.map((ok, i) => (
                    <td key={ROLES[i]} className="px-4 py-2.5 text-center">
                      {ok ? <Check className="mx-auto size-4 text-success-600" aria-label="Allowed" /> : <Minus className="mx-auto size-4 text-slate-300" aria-label="Not allowed" />}
                    </td>
                  ))}
                  <td className="px-4 py-2.5 text-xs text-slate-500">{note ?? 'Always'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Modal open={adding} onClose={() => setAdding(false)} title="Add administrator" description="Preview only: this form is not connected." icon={UserPlus} className="max-w-lg">
        <form onSubmit={(e) => e.preventDefault()} className="space-y-4">
          <Input label="Full name" autoComplete="off" required />
          <Input label="Email" type="email" autoComplete="off" required />
          <Select label="Role" defaultValue="VIEWER" options={ROLES.map((r) => ({ value: r, label: { VIEWER: 'Viewer', ADMIN: 'Admin', SUPER_ADMIN: 'Super admin' }[r] }))} />
          <p className="text-xs text-slate-500">A temporary password would be shown once to you, and the new administrator would have to change it at first sign-in.</p>
          <div className="flex justify-end"><PreviewActionButton icon={UserPlus} size="md" variant="accent">Create account (coming after approval)</PreviewActionButton></div>
        </form>
      </Modal>
    </>
  );
}

function PreviewButtonOpen({ onOpen }) {
  return (
    <button type="button" onClick={onOpen} className="rounded-lg border border-dashed border-slate-300 px-4 py-2 text-sm font-medium text-slate-600 hover:border-brand-400 hover:bg-brand-50">
      Preview the &quot;Add administrator&quot; form
    </button>
  );
}
