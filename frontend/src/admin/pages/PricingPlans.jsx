import { useState } from 'react';
import { BadgeIndianRupee, Eye, EyeOff, ExternalLink, Pencil, Plus, Power, PowerOff, Save, X } from 'lucide-react';
import { Badge, Button, Checkbox, EmptyState, FormAlert, Input, useToast } from '@/components/ui';
import { formatINR } from '@/utils/format';
import { refreshPricing } from '@/config/pricing';
import { adminService } from '../services/adminService';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { useCan, usePricingWriteAccess } from '../context/AdminSessionContext';
import { AdminError, PageHeader, Panel, RefreshButton, Unavailable } from '../components/feedback';
import { DataTable } from '../components/data';
import { ChangeList, SaveDialogs, TextArea, WriteStatus, useSaveFlow } from '../components/forms';

/**
 * Pricing plans shown on the public Pricing page (auctionhub_pricing_plans, backend/src/admin/pricing.service.js).
 * Any admin can view; only a SUPER_ADMIN can add, edit, enable/disable and show/hide (permission pricing:write).
 * A plan is on the public page only when it is BOTH enabled and visible. Plans are never deleted: disable instead.
 * Editing a price never changes a payment already made: each order keeps the amount it was created with.
 */
export const PLAN_LABELS = {
  slug: 'Plan code', name: 'Plan name', priceInr: 'Amount (₹)', originalPriceInr: 'Original price (₹)', durationMonths: 'Duration (months)', description: 'Description',
  features: 'Features', badge: 'Badge', sortOrder: 'Display order', enabled: 'Enabled', visible: 'Shown on Pricing page',
};
const EDITABLE = ['name', 'priceInr', 'originalPriceInr', 'durationMonths', 'description', 'features', 'badge', 'sortOrder', 'enabled', 'visible'];
const EMPTY = { slug: '', name: '', priceInr: '', originalPriceInr: '', durationMonths: '', description: '', features: '', badge: '', sortOrder: '0', enabled: false, visible: false };
export const LIMITS = { maxPrice: 10_000_000, maxMonths: 60, maxFeatures: 12, featureLength: 120 };

const featureLines = (text) => text.split('\n').map((s) => s.trim()).filter(Boolean);
const toForm = (p) => ({
  slug: p.slug, name: p.name, priceInr: String(p.priceInr), originalPriceInr: p.originalPriceInr == null ? '' : String(p.originalPriceInr), durationMonths: String(p.durationMonths), description: p.description ?? '',
  features: (p.features ?? []).join('\n'), badge: p.badge ?? '', sortOrder: String(p.sortOrder ?? 0), enabled: p.enabled, visible: p.visible,
});
/** Form strings → the API's types. */
const toValues = (v) => ({
  slug: v.slug.trim().toLowerCase(), name: v.name.trim(), priceInr: Number(v.priceInr), durationMonths: Number(v.durationMonths),
  originalPriceInr: String(v.originalPriceInr ?? '').trim() === '' ? null : Number(v.originalPriceInr),
  description: v.description.trim() || null, features: featureLines(v.features), badge: v.badge.trim() || null,
  sortOrder: Number(v.sortOrder || 0), enabled: v.enabled, visible: v.visible,
});
const wholeIn = (s, min, max) => /^\d+$/.test(String(s).trim()) && Number(s) >= min && Number(s) <= max;
/** Same rounding as the backend (pricing.config.js discountPercent). null when there is no higher original price. */
export const discountOf = (price, original) => {
  const [p, o] = [Number(price), Number(original)];
  return p > 0 && o > p ? Math.round((1 - p / o) * 100) : null;
};
const duration = (m) => (m % 12 === 0 ? `${m / 12} year${m === 12 ? '' : 's'}` : `${m} month${m === 1 ? '' : 's'}`);

/** Same rules as backend/src/admin/pricing.schemas.js; the server checks again. */
export function validatePlan(v, { creating }) {
  const e = {};
  if (creating) {
    const s = v.slug.trim().toLowerCase();
    if (!s) e.slug = 'Required.';
    else if (s.length < 2 || s.length > 32 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s)) e.slug = 'Use 2–32 lowercase letters, digits and single hyphens (e.g. "quarterly").';
  }
  if (!v.name.trim()) e.name = 'Required.';
  else if (v.name.trim().length > 60) e.name = 'Use at most 60 characters.';
  if (String(v.priceInr).trim() === '') e.priceInr = 'Required.';
  else if (!wholeIn(v.priceInr, 1, LIMITS.maxPrice)) e.priceInr = `Enter whole rupees from 1 to ${LIMITS.maxPrice.toLocaleString('en-IN')}.`;
  if (String(v.originalPriceInr ?? '').trim() !== '') {
    if (!wholeIn(v.originalPriceInr, 1, LIMITS.maxPrice)) e.originalPriceInr = `Enter whole rupees from 1 to ${LIMITS.maxPrice.toLocaleString('en-IN')}, or leave it empty.`;
    else if (!e.priceInr && Number(v.originalPriceInr) <= Number(v.priceInr)) e.originalPriceInr = 'Must be higher than the amount, or empty for no discount.';
  }
  if (String(v.durationMonths).trim() === '') e.durationMonths = 'Required.';
  else if (!wholeIn(v.durationMonths, 1, LIMITS.maxMonths)) e.durationMonths = `Enter whole months from 1 to ${LIMITS.maxMonths}.`;
  if (v.description.trim().length > 300) e.description = 'Use at most 300 characters.';
  const f = featureLines(v.features);
  if (f.length > LIMITS.maxFeatures) e.features = `Use at most ${LIMITS.maxFeatures} features.`;
  else if (f.some((x) => x.length > LIMITS.featureLength)) e.features = `Keep each feature to ${LIMITS.featureLength} characters.`;
  else if (new Set(f.map((x) => x.toLowerCase())).size !== f.length) e.features = 'Each feature must be different.';
  if (v.badge.trim().length > 30) e.badge = 'Use at most 30 characters.';
  if (!wholeIn(v.sortOrder || '0', 0, 999)) e.sortOrder = 'Use a whole number from 0 to 999.';
  return e;
}

const display = (k, v) => {
  if (k === 'priceInr') return formatINR(v);
  if (k === 'originalPriceInr') return v == null ? '—' : formatINR(v);
  if (k === 'durationMonths') return duration(v);
  if (k === 'features') return v.length ? v.join(' · ') : '—';
  return v;
};

export default function PricingPlans() {
  const { data, error, loading, reload } = useAdminQuery(() => adminService.pricingPlans(), []);
  // Pricing has its own switch (ADMIN_PRICING_WRITES_APPROVED), separate from auction/blog editing.
  const access = usePricingWriteAccess();
  const canPricing = useCan('pricing:write');
  const canEdit = access.canWrite && canPricing;
  const reason = !access.canWrite ? access.reason : !canPricing ? 'Saving is not available.' : null;
  const toast = useToast();
  const save = useSaveFlow();
  const [editor, setEditor] = useState(null); // { plan | null } while the form is open
  const [toggle, setToggle] = useState(null); // { plan, field, to } for the confirmation's text

  const plans = data?.plans ?? [];
  const published = plans.filter((p) => p.enabled && p.visible);
  const done = (message) => { refreshPricing(); toast.success(message); reload(); };

  const ask = (plan, field, to) => {
    setToggle({ plan, field, to });
    save.ask(() => adminService.updatePricingPlan(plan.id, plan.version, { [field]: to }), {
      onSuccess: () => {
        setToggle(null);
        const what = field === 'enabled' ? (to ? 'enabled' : 'disabled') : to ? 'shown on the Pricing page' : 'hidden from the Pricing page';
        done(`“${plan.name}” ${what}.`);
      },
    });
  };

  const columns = [
    { key: 'name', header: 'Plan', render: (p) => (
      <div className="min-w-0">
        <p className="font-medium text-brand-950">{p.name}{p.badge && <Badge tone="accent" className="ml-2 align-middle">{p.badge}</Badge>}</p>
        <p className="font-mono text-xs text-slate-500">{p.slug}</p>
      </div>
    ) },
    { key: 'priceInr', header: 'Amount', align: 'right', render: (p) => (
      <>
        <span className="font-medium">{formatINR(p.priceInr)}</span>
        {p.originalPriceInr != null && (
          <span className="block text-xs whitespace-nowrap text-slate-500"><s>{formatINR(p.originalPriceInr)}</s> · {discountOf(p.priceInr, p.originalPriceInr)}% off</span>
        )}
      </>
    ) },
    { key: 'durationMonths', header: 'Duration', render: (p) => duration(p.durationMonths) },
    { key: 'perMonth', header: 'Per month', align: 'right', hideBelow: 'lg', render: (p) => formatINR(Math.round(p.priceInr / p.durationMonths)) },
    { key: 'status', header: 'Status', render: (p) => (
      <div className="flex flex-wrap gap-1.5">
        <Badge tone={p.enabled ? 'success' : 'neutral'}>{p.enabled ? 'Enabled' : 'Disabled'}</Badge>
        <Badge tone={p.visible ? 'brand' : 'neutral'}>{p.visible ? 'Shown' : 'Hidden'}</Badge>
        {p.enabled && p.visible && <Badge tone="accent">Public</Badge>}
      </div>
    ) },
    { key: 'sortOrder', header: 'Order', align: 'right', hideBelow: 'md' },
    { key: 'updatedAt', header: 'Updated', hideBelow: 'xl', render: (p) => <span className="whitespace-nowrap text-slate-500">{p.updatedAt ?? '—'}</span> },
    { key: 'actions', header: <span className="sr-only">Actions</span>, align: 'right', render: (p) => (
      <div className="flex justify-end gap-1.5">
        <Button size="sm" variant="outline" icon={Pencil} onClick={() => setEditor({ plan: p })} aria-label={`Edit ${p.name}`}>Edit</Button>
        <Button size="sm" variant="outline" icon={p.enabled ? PowerOff : Power} disabled={!canEdit} title={reason ?? undefined}
          onClick={() => ask(p, 'enabled', !p.enabled)} aria-label={`${p.enabled ? 'Disable' : 'Enable'} ${p.name}`}>{p.enabled ? 'Disable' : 'Enable'}</Button>
        <Button size="sm" variant="outline" icon={p.visible ? EyeOff : Eye} disabled={!canEdit} title={reason ?? undefined}
          onClick={() => ask(p, 'visible', !p.visible)} aria-label={`${p.visible ? 'Hide' : 'Show'} ${p.name}`}>{p.visible ? 'Hide' : 'Show'}</Button>
      </div>
    ) },
  ];

  const toggleText = toggle && (toggle.field === 'enabled'
    ? (toggle.to
      ? `“${toggle.plan.name}” can then be bought${toggle.plan.visible ? ' and is shown on the public Pricing page at once.' : ' once it is also shown on the Pricing page.'}`
      : `“${toggle.plan.name}” disappears from the public Pricing page and can no longer be bought. Existing subscriptions and payments are not changed.`)
    : (toggle.to
      ? `“${toggle.plan.name}” is shown on the public Pricing page${toggle.plan.enabled ? ' at once.' : ' once it is also enabled.'}`
      : `“${toggle.plan.name}” is removed from the public Pricing page. Existing subscriptions and payments are not changed.`));

  return (
    <>
      <PageHeader title="Pricing plans" crumbs={[{ label: 'Pricing plans' }]}
        description="Subscription plans, amounts and features shown on the public Pricing page."
        actions={(
          <>
            <RefreshButton onClick={reload} loading={loading} />
            <Button to="/pricing" variant="outline" icon={ExternalLink} target="_blank" rel="noreferrer">Public page</Button>
            {data?.configured !== false && (
              <Button variant="accent" icon={Plus} onClick={() => setEditor({ plan: null })} disabled={Boolean(editor && !editor.plan)}>New plan</Button>
            )}
          </>
        )} />
      {reason && <WriteStatus access={{ canWrite: false, reason }} />}

      {!editor && (
        <SaveDialogs save={save} onReload={reload} confirmLabel={toggle ? 'Yes, change it' : 'Confirm'}
          title={toggle ? `${toggle.field === 'enabled' ? (toggle.to ? 'Enable' : 'Disable') : toggle.to ? 'Show' : 'Hide'} “${toggle?.plan.name}”?` : 'Confirm'}
          message={toggleText ?? ''} />
      )}

      {error ? <AdminError error={error} onRetry={reload} />
        : data?.configured === false ? (
          <Unavailable title="Pricing plans are not set up yet" icon={BadgeIndianRupee}>
            The pricing plans table has not been created in the database (migration 005 is waiting for the owner&apos;s approval).
            Until then the public Pricing page shows no plans and nothing can be bought.
          </Unavailable>
        ) : (
          <div className="space-y-6">
            {editor && (
              <PlanEditor key={editor.plan ? `${editor.plan.id}:${editor.plan.version}` : 'new'} plan={editor.plan} canEdit={canEdit} reason={reason}
                onClose={() => setEditor(null)} onReload={reload}
                onSaved={(message) => { setEditor(null); done(message); }} />
            )}
            {!loading && data?.checkoutApproved === false && (
              <FormAlert tone="warning" title="Plans are shown but can't be bought yet">
                Plans that are enabled and shown appear on the public Pricing page. None can be bought until the owner approves the prices for sale (PRICING_APPROVED).
              </FormAlert>
            )}
            {!loading && (
              <p className="text-sm text-slate-600" role="status">
                {published.length
                  ? <>The public Pricing page shows <strong>{published.length}</strong> of {plans.length} plan{plans.length === 1 ? '' : 's'}. A plan is shown only when it is both enabled and shown.</>
                  : <>No plan is both enabled and shown, so the public Pricing page lists no plans and nothing can be bought.</>}
              </p>
            )}
            <DataTable caption="Pricing plans" columns={columns} rows={plans} loading={loading}
              empty={<EmptyState icon={BadgeIndianRupee} title="No pricing plans yet" description="Add the first plan. New plans start disabled and hidden, so nothing is public until you switch it on." />} />
          </div>
        )}
    </>
  );
}

/** Add or edit one plan. The plan code is set once and can't change (payment orders refer to it). */
function PlanEditor({ plan, canEdit, reason, onClose, onSaved, onReload }) {
  const creating = !plan;
  const save = useSaveFlow();
  const [original] = useState(() => (plan ? toForm(plan) : EMPTY));
  const [v, setV] = useState(original);
  const [touched, setTouched] = useState(false);
  const errors = validatePlan(v, { creating });
  const shown = { ...(touched ? errors : {}), ...save.fieldErrors };
  const count = Object.keys(errors).length;
  const next = toValues(v);
  const before = plan ? toValues(original) : null;
  const changed = creating ? [] : EDITABLE.filter((k) => JSON.stringify(next[k]) !== JSON.stringify(before[k]));
  const set = (k) => (e) => setV((p) => ({ ...p, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  // The discount is never stored: it follows from the two prices. Typing one sets the amount from the original price.
  const [typedDiscount, setTypedDiscount] = useState(null);
  const hasOriginal = wholeIn(v.originalPriceInr, 2, LIMITS.maxPrice);
  const setDiscount = (e) => {
    const text = e.target.value;
    setTypedDiscount(text);
    if (wholeIn(text, 1, 99)) setV((p) => ({ ...p, priceInr: String(Math.max(1, Math.round(Number(p.originalPriceInr) * (1 - Number(text) / 100)))) }));
  };
  const field = (k, props = {}) => ({ value: v[k], onChange: set(k), error: shown[k], label: PLAN_LABELS[k], ...props });

  const submit = (e) => {
    e.preventDefault();
    setTouched(true);
    if (count || !canEdit || (!creating && !changed.length)) return;
    if (creating) {
      save.ask(() => adminService.createPricingPlan(next), { onSuccess: () => onSaved(`Plan “${next.name}” added.`) });
    } else {
      save.ask(() => adminService.updatePricingPlan(plan.id, plan.version, Object.fromEntries(changed.map((k) => [k, next[k]]))),
        { onSuccess: () => onSaved(`Plan “${next.name}” saved.`) });
    }
  };

  const goesPublic = next.enabled && next.visible;
  const priceChanged = changed.includes('priceInr') || changed.includes('durationMonths');
  return (
    <Panel title={creating ? 'New plan' : `Edit “${plan.name}”`}
      description={creating ? 'Starts disabled and hidden unless you tick both boxes.' : `Plan code ${plan.slug} · version ${plan.version}`}
      actions={<Button size="sm" variant="ghost" icon={X} onClick={onClose} aria-label="Close the plan form">Close</Button>}>
      <SaveDialogs save={save} onReload={onReload} confirmLabel={creating ? 'Add plan' : 'Save changes'}
        title={creating ? `Add “${next.name}”?` : `Save ${changed.length} change${changed.length === 1 ? '' : 's'} to “${plan.name}”?`}
        message={[
          goesPublic ? 'This plan will be on the public Pricing page as soon as it is saved.' : 'This plan will not be on the public Pricing page (it needs to be both enabled and shown).',
          !creating && priceChanged ? 'The new amount applies to new purchases only; payments already made and active subscriptions are not changed.' : null,
        ].filter(Boolean).join(' ')}>
        <ChangeList labels={PLAN_LABELS} changes={creating
          ? ['slug', 'name', 'priceInr', 'originalPriceInr', 'durationMonths', 'enabled', 'visible'].map((k) => ({ key: k, to: display(k, next[k]) }))
          : changed.map((k) => ({ key: k, from: display(k, before[k]), to: display(k, next[k]) }))} />
      </SaveDialogs>

      <form noValidate onSubmit={submit} className="grid gap-4 md:grid-cols-2">
        {creating
          ? <Input {...field('slug')} required maxLength={32} placeholder="quarterly" hint="Permanent id used by payments. Lowercase letters, digits, hyphens. Can't be changed later." />
          : <Input label={PLAN_LABELS.slug} value={plan.slug} readOnly disabled hint="Set when the plan was added; can't be changed." />}
        <Input {...field('name')} required maxLength={60} placeholder="Quarterly" />
        <Input {...field('priceInr')} required inputMode="numeric" placeholder="e.g. 1499" hint="Whole rupees, charged for the whole period." />
        <Input {...field('originalPriceInr')} inputMode="numeric" placeholder="e.g. 1999" hint="Shown struck through beside the amount. Leave empty for no discount." />
        <Input label="Discount (%)" inputMode="numeric" value={typedDiscount ?? String(discountOf(v.priceInr, v.originalPriceInr) ?? '')} onChange={setDiscount} onBlur={() => setTypedDiscount(null)}
          disabled={!hasOriginal} hint={hasOriginal ? 'Worked out from the two prices. Change it to set the amount.' : 'Enter an original price first.'} />
        <Input {...field('durationMonths')} required inputMode="numeric" placeholder="e.g. 3" hint={`1 to ${LIMITS.maxMonths} months.`} />
        <TextArea {...field('description')} rows={2} maxLength={300} className="md:col-span-2" hint="One or two sentences under the plan name (optional)." />
        <TextArea {...field('features')} rows={5} className="md:col-span-2" hint={`One feature per line, up to ${LIMITS.maxFeatures}. Shown as a checklist on the plan card.`} />
        <Input {...field('badge')} maxLength={30} placeholder="Most popular" hint="Short label on the card (optional)." />
        <Input {...field('sortOrder')} inputMode="numeric" hint="Lower numbers are shown first." />
        <div className="flex flex-wrap gap-x-6 gap-y-2 md:col-span-2">
          <Checkbox checked={v.enabled} onChange={set('enabled')}>{PLAN_LABELS.enabled} (can be bought)</Checkbox>
          <Checkbox checked={v.visible} onChange={set('visible')}>{PLAN_LABELS.visible}</Checkbox>
        </div>
        <div className="flex flex-col gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between md:col-span-2">
          <p className="text-sm text-slate-500" role={touched && count ? 'alert' : undefined}>
            {touched && count ? <span className="text-danger-600">{count} field{count === 1 ? ' needs' : 's need'} attention.</span>
              : creating ? 'Check the amount and duration before adding.' : changed.length ? `${changed.length} field${changed.length === 1 ? '' : 's'} changed.` : 'No changes yet.'}
          </p>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="accent" icon={Save} disabled={!canEdit || (!creating && !changed.length)} title={reason ?? undefined}>
              {creating ? 'Add plan' : 'Save changes'}
            </Button>
          </div>
        </div>
      </form>
    </Panel>
  );
}
