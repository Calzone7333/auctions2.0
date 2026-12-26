import { CloudOff, RefreshCw } from 'lucide-react';
import Button from './Button';

/** Friendly message for an API error from services/api.js, with an optional retry. */
export function describeApiError(error) {
  if (!error) return null;
  if (error.network) return { title: "Can't reach Madras Auction", text: 'Check your internet connection and try again.' };
  if (error.status === 503) return { title: 'Listings are temporarily unavailable', text: 'Our data service is not responding right now. Please try again in a few minutes.' };
  if (error.status === 429) return { title: 'Too many requests', text: 'Please wait a moment and try again.' };
  if (error.status === 400) return { title: "Those filters didn't work", text: error.details?.map((d) => `${d.field}: ${d.issue}`).join('; ') || error.message };
  return { title: 'Something went wrong', text: 'Please try again.' };
}

export default function ErrorState({ error, onRetry, title, description }) {
  const d = describeApiError(error) ?? {};
  return (
    <div role="alert" className="flex flex-col items-center rounded-card border border-danger-600/20 bg-danger-50/40 px-6 py-12 text-center">
      <CloudOff className="size-10 text-danger-600/60" />
      <h3 className="mt-4 text-base">{title ?? d.title}</h3>
      {(description ?? d.text) && <p className="mt-1 max-w-md text-sm text-slate-600">{description ?? d.text}</p>}
      {onRetry && <Button variant="outline" icon={RefreshCw} className="mt-6" onClick={onRetry}>Try again</Button>}
    </div>
  );
}
