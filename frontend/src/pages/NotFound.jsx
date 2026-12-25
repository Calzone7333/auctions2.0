import { SearchX } from 'lucide-react';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { Button, EmptyState } from '@/components/ui';

export default function NotFound() {
  useDocumentTitle('Page not found');
  return (
    <div className="container-page section">
      <EmptyState icon={SearchX} title="Page not found" description="The page you are looking for doesn't exist or has moved." action={<Button to="/">Back to home</Button>} />
    </div>
  );
}
