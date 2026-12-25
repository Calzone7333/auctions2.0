import { Link } from 'react-router-dom';
import { Phone, Mail, MapPin } from 'lucide-react';
import { FOOTER_LINKS, PATHS, SITE } from '@/config/site';
import Logo from './Logo';

export default function Footer() {
  const contacts = [
    SITE.phone && { icon: Phone, label: SITE.phone, href: `tel:${SITE.phone.replace(/\s/g, '')}` },
    SITE.email && { icon: Mail, label: SITE.email, href: `mailto:${SITE.email}` },
    SITE.address && { icon: MapPin, label: SITE.address },
  ].filter(Boolean);

  return (
    <footer className="bg-brand-950 text-white/70">
      <div className="container-page grid gap-10 py-14 sm:grid-cols-2 lg:grid-cols-6">
        <div className="sm:col-span-2">
          <Logo light />
          <p className="mt-4 max-w-sm text-sm leading-relaxed">
            Search bank auction listings in one place: reserve prices, EMD amounts, auction dates and the bank running each sale.
          </p>
          <ul className="mt-6 space-y-2 text-sm">
            {contacts.map(({ icon: Icon, label, href }) => (
              <li key={label} className="flex items-center gap-2">
                <Icon className="size-4 text-accent-400" />
                {href ? <a href={href} className="hover:text-white">{label}</a> : label}
              </li>
            ))}
            <li><Link to={PATHS.contact} className="font-medium text-accent-300 hover:text-accent-200">Send us a message →</Link></li>
          </ul>
        </div>
        {FOOTER_LINKS.map((col) => (
          <nav key={col.title} aria-label={`Footer: ${col.title}`}>
            <h3 className="text-sm font-semibold text-white">{col.title}</h3>
            <ul className="mt-4 space-y-2.5 text-sm">
              {col.links.map((l) => <li key={l.to}><Link to={l.to} className="transition-colors hover:text-white">{l.label}</Link></li>)}
            </ul>
          </nav>
        ))}
      </div>
      <div className="border-t border-white/10">
        <div className="container-page flex flex-col gap-2 py-5 text-xs sm:flex-row sm:justify-between">
          <p>© {new Date().getFullYear()} {SITE.name}</p>
          <p>Auctions are conducted by the respective banks. Always verify details in the bank's sale notice before bidding.</p>
        </div>
      </div>
    </footer>
  );
}
