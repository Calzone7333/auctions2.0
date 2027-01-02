import { Badge } from '@/components/ui';

// Status badges always carry a text label; colour is never the only signal.
// One colour per status, all from the theme: Upcoming blue, Live gold (with a dot), Completed green, Date TBC grey.
// Red stays reserved for "Unlisted".
const AUCTION = {
  upcoming: { tone: 'brand', label: 'Upcoming' },
  live: { tone: 'accent', label: 'Live', dot: true },
  closed: { tone: 'success', label: 'Completed' },
  tbc: { tone: 'neutral', label: 'Date TBC' },
};
export const AUCTION_STATUS_LABELS = Object.fromEntries(Object.entries(AUCTION).map(([k, v]) => [k, v.label]));

export function AuctionStatusBadge({ status }) {
  const s = AUCTION[status] ?? { tone: 'neutral', label: status ?? 'Unknown' };
  return (
    <Badge tone={s.tone}>
      {s.dot && <span aria-hidden className="size-1.5 rounded-full bg-current motion-safe:animate-pulse" />}
      {s.label}
    </Badge>
  );
}

export const ListedBadge = ({ listed }) => (listed ? null : <Badge tone="danger">Unlisted</Badge>);

const USER = { active: { tone: 'success', label: 'Active' }, blocked: { tone: 'danger', label: 'Blocked' }, locked: { tone: 'warning', label: 'Locked' } };
export function UserStatusBadge({ status }) {
  const s = USER[status] ?? { tone: 'neutral', label: status };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

export const RoleBadge = ({ role }) => <Badge tone={role === 'ADMIN' ? 'accent' : 'neutral'}>{role === 'ADMIN' ? 'Admin' : 'User'}</Badge>;
/** auctionhub_admins.role (the panel's own roles; unrelated to users.role). */
const ADMIN_ROLE_LABELS = { SUPER_ADMIN: ['Super admin', 'accent'], ADMIN: ['Admin', 'brand'], VIEWER: ['Viewer', 'neutral'] };
export const AdminRoleBadge = ({ role }) => { const [label, tone] = ADMIN_ROLE_LABELS[role] ?? [role ?? '—', 'neutral']; return <Badge tone={tone}>{label}</Badge>; };
export const PlanBadge = ({ type }) => <Badge tone={type === 'PREMIUM' ? 'brand' : 'neutral'}>{type === 'PREMIUM' ? 'Premium' : 'Free'}</Badge>;
export const OnOffBadge = ({ on, onLabel = 'Enabled', offLabel = 'Off' }) => <Badge tone={on ? 'success' : 'neutral'}>{on ? onLabel : offLabel}</Badge>;
