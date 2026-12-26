import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, MapPin } from 'lucide-react';
import { PATHS } from '@/config/site';
import { BUDGETS } from '@/data/categories';
import { FILTER_CATEGORIES } from '@/config/taxonomy';
import Input from '@/components/ui/Input';
import Select from '@/components/ui/Select';
import Button from '@/components/ui/Button';

/** Hero search. Submits to /auctions with query params that the listings page reads. */
export default function SearchBar() {
  const navigate = useNavigate();
  const [f, setF] = useState({ q: '', category: '', budget: '' });
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));

  const submit = (e) => {
    e.preventDefault();
    const params = new URLSearchParams(Object.entries(f).filter(([, v]) => v));
    navigate(`${PATHS.auctions}?${params}`);
  };

  return (
    <form onSubmit={submit} role="search" className="grid gap-3 rounded-2xl border border-line bg-surface p-3 shadow-card-hover sm:grid-cols-2 lg:grid-cols-[1.6fr_1fr_1fr_auto]">
      <Input aria-label="City or locality" icon={MapPin} placeholder="City, locality or keyword" value={f.q} onChange={set('q')} />
      <Select aria-label="Category" value={f.category} onChange={set('category')} options={[{ value: '', label: 'All categories' }, ...FILTER_CATEGORIES]} />
      <Select aria-label="Budget" value={f.budget} onChange={set('budget')} options={BUDGETS} />
      <Button type="submit" variant="primary" icon={Search} className="sm:col-span-2 lg:col-span-1 lg:px-7">Search</Button>
    </form>
  );
}
