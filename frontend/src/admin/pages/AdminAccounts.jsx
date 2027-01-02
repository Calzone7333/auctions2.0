import { useState } from 'react';
import { Check, Copy, KeyRound, Minus, Power, PowerOff, ShieldCheck, UserPlus } from 'lucide-react';
import { Badge, Button, Checkbox, FormAlert, Input, Modal, Select, useToast } from '@/components/ui';
import { formatDateTime } from '@/utils/format';
import { useAdminSession, useCan } from '../context/AdminSessionContext';
import { adminService } from '../services/adminService';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { PageHeader, Panel, RefreshButton } from '../components/feedback';
import { DataTable } from '../components/data';
import { AdminRoleBadge } from '../components/badges';
import { SaveDialogs, useSaveFlow } from '../components/forms';

/**
 * What each role can do, as the server enforces it (backend/src/admin/admin.routes.js: ADMIN_ROLES, WRITE_ROLES,
 * PRICING_ROLES, MANAGEMENT_ROLES). Changes also need their own approval switch; nothing can be deleted by any role.
 * Keep this in step with the routes: it describes them, it does not grant anything.
 */
const ROLES = ['VIEWER', 'ADMIN', 'SUPER_ADMIN'];
const MATRIX = [
  ['View the dashboard, auctions, media, banks, categories and reports', [1, 1, 1]],
  ['View subscription and payment summaries', [1, 1, 1]],
  ['Add, edit, publish and unpublish auctions, with their images and notices', [0, 1, 1], 'Only while auction and blog editing is approved'],
  ['Add and edit blog posts', [0, 1, 1], 'Only while auction and blog editing is approved'],
  ['Create and edit pricing plans', [0, 0, 1], 'Only while pricing editing is approved'],
  ['See admin accounts; create Admin and Viewer accounts; change their role; activate or disable them', [0, 0, 1], 'Changes only while admin management is approved'],
  ['Create or change a Super Admin account, reset passwords, unlock accounts', [0, 0, 0], 'Server command line only (provision-admin.js)'],
  ['Change your own role or status', [0, 0, 0], 'Not available to any role'],
  ['Delete auctions, blogs, plans or accounts', [0, 0, 0], 'Not available to any role'],
  ["Change a customer's account, plan or payment", [0, 0, 0], 'Not available in the admin panel'],
];
const ROLE_OPTIONS = [{ value: 'VIEWER', label: 'Viewer (read only)' }, { value: 'ADMIN', label: 'Admin' }];
const EMPTY = { fullName: '', email: '', role: 'VIEWER', activate: false };

/**
 * Admin management (/admin/admin-management): SUPER_ADMIN only. The route shows this page only with `admins:read`,
 * and the server answers 403 SUPER_ADMIN_REQUIRED to anyone else whatever this page does.
 * Changes need `admins:manage` (ADMIN_MANAGEMENT_APPROVED on the server). Super Admin accounts and your own account
 * can't be changed here; there is no delete.
 */
export default function AdminAccounts() {
  const session = useAdminSession();
  const canManage = useCan('admins:manage');
  const toast = useToast();
  const { data: admins, error, loading, reload } = useAdminQuery(() => adminService.admins(), []);
  const [adding, setAdding] = useState(false);
  const [created, setCreated] = useState(null); // { admin, temporaryPassword }: shown once
  const change = useSaveFlow();
  const [pending, setPending] = useState(null); // { title, message, confirmLabel }

  const ask = (row, kind) => {
    const name = row.fullName;
    const plan = kind === 'role'
      ? { to: row.role === 'ADMIN' ? 'VIEWER' : 'ADMIN', run: (to) => adminService.setAdminRole(row.id, to) }
      : { to: row.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE', run: (to) => adminService.setAdminStatus(row.id, to, to === 'DISABLED' ? 'other' : undefined) };
    const label = { VIEWER: 'Viewer', ADMIN: 'Admin', DISABLED: 'Disable', ACTIVE: 'Activate' }[plan.to];
    setPending(kind === 'role'
      ? { title: `Make ${name} ${label === 'Viewer' ? 'a Viewer' : 'an Admin'}?`, message: 'Their current sessions end at once; they sign in again with the new role.', confirmLabel: `Make ${label}` }
      : { title: `${label} ${name}?`, message: plan.to === 'DISABLED' ? 'They are signed out everywhere and can no longer sign in. The account is kept, not deleted.' : 'They can sign in again with their password.', confirmLabel: label });
    change.ask(() => plan.run(plan.to), { onSuccess: () => { toast.success('Admin account updated.'); reload(); } });
  };

  const columns = [
    { key: 'name', header: 'Administrator', render: (r) => (
      <div className="min-w-0">
        <p className="truncate font-medium text-brand-950">{r.fullName}{r.id === session?.admin?.id && <span className="ml-1.5 text-xs font-normal text-slate-500">(you)</span>}</p>
        <p className="truncate text-xs text-slate-500">{r.email}</p>
      </div>
    ) },
    { key: 'role', header: 'Role', render: (r) => <AdminRoleBadge role={r.role} /> },
    { key: 'status', header: 'Status', render: (r) => (
      <div className="flex flex-wrap gap-1">
        <Badge tone={r.status === 'ACTIVE' ? 'success' : 'neutral'}>{r.status === 'ACTIVE' ? 'Active' : 'Disabled'}</Badge>
        {r.locked && <Badge tone="warning">Locked</Badge>}
        {r.mustChangePassword && <Badge tone="accent">Temporary password</Badge>}
      </div>
    ) },
    { key: 'lastLoginAt', header: 'Last sign-in', hideBelow: 'md', render: (r) => (r.lastLoginAt ? formatDateTime(r.lastLoginAt) : 'Never') },
    { key: 'actions', header: <span className="sr-only">Actions</span>, render: (r) => {
      if (r.id === session?.admin?.id) return <span className="text-xs text-slate-400">Your account</span>;
      if (r.role === 'SUPER_ADMIN') return <span className="text-xs text-slate-400" title="Changed only on the server">Protected</span>;
      if (!canManage) return null;
      return (
        <div className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="outline" onClick={() => ask(r, 'role')}>{r.role === 'ADMIN' ? 'Make Viewer' : 'Make Admin'}</Button>
          <Button size="sm" variant="outline" icon={r.status === 'ACTIVE' ? PowerOff : Power} onClick={() => ask(r, 'status')}>{r.status === 'ACTIVE' ? 'Disable' : 'Activate'}</Button>
        </div>
      );
    } },
  ];

  return (
    <>
      <PageHeader title="Admin management" description="Who can use the admin panel and with which role. Super Admin only. Accounts are disabled, never deleted."
        actions={<>
          <RefreshButton onClick={reload} loading={loading && Boolean(admins)} />
          {canManage && <Button icon={UserPlus} variant="accent" onClick={() => setAdding(true)}>Add administrator</Button>}
        </>} />

      {!canManage && (
        <FormAlert tone="info" title="Changes are switched off" className="mb-4">
          <p>You can see the admin accounts. Creating accounts and changing roles or status wait for the owner&apos;s approval (ADMIN_MANAGEMENT_APPROVED on the server).</p>
        </FormAlert>
      )}
      <SaveDialogs save={change} title={pending?.title} message={pending?.message} confirmLabel={pending?.confirmLabel ?? 'Confirm'} />

      <DataTable columns={columns} rows={admins} loading={loading} error={error} onRetry={reload} caption="Admin accounts" />

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Panel className="xl:col-span-2" title="Role permissions" description="Checked by the server on every request." bodyClassName="p-0">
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
        <Panel title="Account rules">
          <ul className="space-y-2 text-sm text-slate-600">
            <li>No public admin registration. The first Super Admin is created once on the private setup page, which then closes for good.</li>
            <li>New accounts are Admin or Viewer, start disabled unless you activate them, and get a temporary password shown to you once. It must be changed at first sign-in.</li>
            <li>Changing a role or disabling an account signs that administrator out everywhere at once.</li>
            <li className="flex gap-1.5"><KeyRound className="mt-0.5 size-4 shrink-0 text-slate-400" />Forgotten passwords and lock-outs are fixed on the server&apos;s command line.</li>
          </ul>
        </Panel>
      </div>

      {adding && <AddAdministrator onClose={() => setAdding(false)} onCreated={(res) => { setAdding(false); setCreated(res); reload(); }} />}
      <TemporaryPassword created={created} onClose={() => setCreated(null)} />
    </>
  );
}

function AddAdministrator({ onClose, onCreated }) {
  const [values, setValues] = useState(EMPTY);
  const save = useSaveFlow();
  const set = (k) => (e) => setValues((v) => ({ ...v, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const submit = (e) => {
    e.preventDefault();
    save.ask(() => adminService.createAdmin(values), { onSuccess: (res) => onCreated(res?.data ?? res) });
  };
  return (
    <Modal open onClose={onClose} title="Add administrator" description="An Admin or Viewer account. Super Admin accounts are created only on the server." icon={UserPlus} className="max-w-lg">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <SaveDialogs save={save} title={`Create ${values.role === 'ADMIN' ? 'an Admin' : 'a Viewer'} account for ${values.fullName || 'this person'}?`}
          message={values.activate ? 'They can sign in as soon as you give them the temporary password.' : 'The account starts disabled; activate it when they should start.'}
          confirmLabel="Create account" />
        <Input label="Full name" autoComplete="off" required value={values.fullName} onChange={set('fullName')} error={save.fieldErrors.fullName} />
        <Input label="Email" type="email" autoComplete="off" required value={values.email} onChange={set('email')} error={save.fieldErrors.email} />
        <Select label="Role" value={values.role} onChange={set('role')} options={ROLE_OPTIONS} error={save.fieldErrors.role} />
        <Checkbox checked={values.activate} onChange={set('activate')}>Activate now (otherwise it starts disabled)</Checkbox>
        <p className="text-xs text-slate-500">A temporary password is shown to you once. The new administrator must change it at first sign-in.</p>
        <div className="flex justify-end gap-3">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="accent" icon={UserPlus}>Create account</Button>
        </div>
      </form>
    </Modal>
  );
}

/** Shown once, right after creation. Never stored in the browser; closing it loses the password for good. */
function TemporaryPassword({ created, onClose }) {
  const [copied, setCopied] = useState(false);
  if (!created) return null;
  const copy = async () => { try { await navigator.clipboard.writeText(created.temporaryPassword); setCopied(true); } catch { setCopied(false); } };
  return (
    <Modal open onClose={() => { setCopied(false); onClose(); }} title="Account created" icon={ShieldCheck} role="alertdialog" className="max-w-lg"
      description={`${created.admin.fullName} (${created.admin.email}) · ${created.admin.role === 'ADMIN' ? 'Admin' : 'Viewer'} · ${created.admin.status === 'ACTIVE' ? 'active' : 'disabled'}`}>
      <FormAlert tone="warning" title="Temporary password: shown only now">
        <p>Give it to them privately (not by email with the address). It can&apos;t be shown again; if it is lost, reset it on the server.</p>
      </FormAlert>
      <div className="mt-4 flex items-center gap-2">
        <code className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm break-all" data-testid="temporary-password">{created.temporaryPassword}</code>
        <Button type="button" size="sm" variant="outline" icon={Copy} onClick={copy}>{copied ? 'Copied' : 'Copy'}</Button>
      </div>
      <div className="mt-5 flex justify-end"><Button type="button" onClick={() => { setCopied(false); onClose(); }}>Done</Button></div>
    </Modal>
  );
}
