import { MapPin } from 'lucide-react';
import DirectoryPage from '@/components/content/DirectoryPage';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';

export default function Locations() {
  useDocumentTitle('Bank auctions by location', 'Browse bank auction properties by city and town across Chennai and Tamil Nadu.');
  return (
    <DirectoryPage
      kind="cities" param="city" icon={MapPin}
      noun={{ singular: 'city', plural: 'locations' }}
      title="Auctions by location"
      description="Cities and districts with active bank auction listings. Choose one to see its listings."
      crumbs={[{ label: 'Locations' }]}
      missingNote="Their auction records don't include a city, so they can't be grouped by location. Search by locality or address on the All auctions page to find them."
    />
  );
}
