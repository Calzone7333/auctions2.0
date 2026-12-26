import { Heart, Loader2 } from 'lucide-react';
import { useSavedAuctions } from '@/hooks/useSavedAuctions';
import { useToast } from '@/components/ui/Toast';
import { cn } from '@/utils/format';
import { ACCOUNT_CHANGES_ENABLED } from '@/config/features';

/**
 * Save / unsave an auction. Signed-out visitors are sent to the login page and brought back afterwards.
 * variant "icon" (on cards) or "button" (details page).
 */
export default function SaveButton(props) {
  // Saving and removing properties is off until approved (config/features.js): show no control at all.
  if (!ACCOUNT_CHANGES_ENABLED) return null;
  return <SaveToggle {...props} />;
}

function SaveToggle({ auctionId, variant = 'icon', className }) {
  const { isSaved, isPending, toggle, signedIn, ready } = useSavedAuctions();
  const saved = isSaved(auctionId);
  const pending = isPending(auctionId) || !ready;
  const label = !signedIn ? 'Log in to save this property' : saved ? 'Remove from saved properties' : 'Save this property';
  const Icon = pending ? Loader2 : Heart;
  const toast = useToast();
  const onClick = async () => {
    const r = await toggle(auctionId);
    if (r?.ok) toast.success(r.saved ? 'Saved to your properties.' : 'Removed from your saved properties.');
    else if (r?.error) toast.error(r.error.network ? "Can't reach the server. Nothing was changed." : r.error.message || "That didn't work. Nothing was changed.", { title: r.error.status === 503 ? 'Saving isn\'t available' : undefined });
  };

  if (variant === 'button') {
    return (
      <button type="button" onClick={onClick} disabled={pending} aria-pressed={signedIn ? saved : undefined}
        className={cn('inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg border text-sm font-medium transition-colors disabled:opacity-60',
          saved ? 'border-danger-600/30 bg-danger-50 text-danger-600' : 'border-slate-300 bg-surface text-brand-950 hover:border-brand-400 hover:bg-brand-50', className)}>
        <Icon className={cn('size-4', pending && 'animate-spin', saved && !pending && 'fill-current')} />
        {!signedIn ? 'Log in to save' : saved ? 'Saved' : 'Save property'}
      </button>
    );
  }
  return (
    <button type="button" onClick={onClick} disabled={pending} aria-label={label} title={label} aria-pressed={signedIn ? saved : undefined}
      className={cn('grid size-9 place-items-center rounded-full bg-white/90 shadow transition-colors hover:bg-surface disabled:opacity-60', className)}>
      <Icon className={cn('size-4', pending && 'animate-spin', saved ? 'fill-danger-600 text-danger-600' : 'text-slate-600')} />
    </button>
  );
}
