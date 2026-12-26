import { adminService } from '../services/adminService';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { AdminError, LoadingBlock, PageHeader, Panel, RefreshButton } from '../components/feedback';
import { OnOffBadge } from '../components/badges';
import { SignOutButton } from './Profile';
import { useDevPreview } from '../context/AdminSessionContext';
import { SITE } from '@/config/site';

/**
 * Read-only view of which features are switched on. Values come from the server as booleans/durations;
 * no secret, host name or account name is ever sent. Settings are changed in backend/.env by the owner.
 */
export default function Settings() {
  const { data: s, error, loading, reload } = useAdminQuery(() => adminService.settings(), []);
  const devPreview = useDevPreview();
  return (
    <>
      <PageHeader title="Settings" description={`Which ${SITE.name} features are switched on. These are set by the site owner on the server and can't be changed from here.`}
        actions={<><RefreshButton onClick={reload} loading={loading && Boolean(s)} />{!devPreview && <SignOutButton />}</>} />
      {error ? <AdminError error={error} onRetry={reload} /> : loading ? <LoadingBlock rows={6} /> : (
        <div className="grid gap-6 lg:grid-cols-2">
          {import.meta.env.DEV && s.devPreview && (
            <SettingGroup title="Development preview" rows={[
              ['Preview', <OnOffBadge on={s.devPreview.enabled} onLabel="On (this computer only)" />, 'ADMIN_DEV_PREVIEW with NODE_ENV=development; never in production'],
              ['Changes', <OnOffBadge on={s.devPreview.writes} onLabel="Enabled" offLabel="Read-only" />, 'The preview can only read'],
              ['Admin account table', <OnOffBadge on={s.adminAccounts?.tableExists === true} onLabel="Created" offLabel="Not created" />, 'auctionhub_admins (migration 002)'],
            ]} />
          )}
          <SettingGroup title="Admin panel" rows={[
            ['Admin panel', <OnOffBadge on={s.adminPanel.enabled} />, 'Owner approval (ADMIN_PANEL_APPROVED)'],
            ['Changes from the panel', <OnOffBadge on={s.adminPanel.writesEnabled} onLabel="Enabled" offLabel="Read-only" />, 'Add, edit and delete actions'],
            ['User directory', <OnOffBadge on={s.userDirectory.enabled} />, 'Viewing other users\' names and emails'],
            ['Notifications', <OnOffBadge on={s.notifications.enabled} offLabel="Not available" />, 'Needs an approved notification store'],
          ]} />
          {s.adminAuth && (
            <SettingGroup title="Administrator sign-in" rows={[
              ['Accounts', 'Separate admin accounts', 'Stored apart from customer accounts; created by the site owner'],
              ['Sign-in', 'Email and password', 'Account locks after repeated failed attempts'],
              ['Session ends when inactive for', `${s.adminAuth.idleMinutes} minutes`],
              ['Longest session', `${s.adminAuth.maxHours} hours`],
            ]} />
          )}
          <SettingGroup title="Public site sign-in" rows={[
            ['Sign-in', <OnOffBadge on={s.auth.signIn} />],
            ['Registration', <OnOffBadge on={s.auth.registration} />],
            ['Password reset by email', <OnOffBadge on={s.auth.passwordReset} />, 'Needs the email provider (AWS SES)'],
            ['Access token lifetime', `${s.auth.accessTokenMinutes} minutes`],
            ['Sign-in lasts', `${s.auth.refreshTokenDays} days, or ${s.auth.rememberMeDays} with "keep me signed in"`],
          ]} />
          <SettingGroup title="Public site" rows={[
            ['Property images and notices', <OnOffBadge on={s.publicSite.mediaConfigured} onLabel="Shown" offLabel="Hidden" />],
            ['Full details need sign-in', <OnOffBadge on={s.publicSite.detailsLoginGate} />],
            ['Bank contact details shown publicly', <OnOffBadge on={s.publicSite.bankContactDetailsPublic} onLabel="Shown" offLabel="Hidden" />, 'Decision D4: may name bank officers'],
          ]} />
          <SettingGroup title="Database safety" rows={[
            ['Auction reads are read-only', <OnOffBadge on={s.database.auctionReadsReadOnly} onLabel="Yes" offLabel="No" />, 'Every auction query runs in a READ ONLY session'],
          ]} />
        </div>
      )}
    </>
  );
}

function SettingGroup({ title, rows }) {
  return (
    <Panel title={title} bodyClassName="p-0">
      <dl className="divide-y divide-slate-100">
        {rows.map(([label, value, hint]) => (
          <div key={label} className="flex items-center justify-between gap-4 px-5 py-3">
            <div>
              <dt className="text-sm text-slate-800">{label}</dt>
              {hint && <p className="text-xs text-slate-500">{hint}</p>}
            </div>
            <dd className="shrink-0 text-right text-sm text-slate-700">{value}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}
