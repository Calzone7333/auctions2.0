import { SearchX } from 'lucide-react';
import { useSeo } from '@/hooks/useSeo';
import { Button, EmptyState } from '@/components/ui';

export default function NotFound() {
  useSeo({ title: 'Page not found', noindex: true });
  return (
    <div className="container-page section">
      <EmptyState icon={SearchX} title="Page not found" description="The page you are looking for doesn't exist or has moved." action={<Button to="/">Back to home</Button>} />
    </div>
  );
}
