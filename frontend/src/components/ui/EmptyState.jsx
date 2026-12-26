import { Inbox } from 'lucide-react';

export default function EmptyState({ icon: Icon = Inbox, title, description, action }) {
  return (
    <div className="flex flex-col items-center rounded-card border border-dashed border-slate-300 bg-surface px-6 py-14 text-center">
      <Icon className="size-10 text-slate-300" />
      <h3 className="mt-4 text-base">{title}</h3>
      {description && <p className="mt-1 max-w-md text-sm text-slate-500">{description}</p>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}
