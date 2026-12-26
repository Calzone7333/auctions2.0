import { Link } from 'react-router-dom';
import { Phone, Mail, MapPin, ArrowRight } from 'lucide-react';
import { FOOTER_LINKS, PATHS, SITE } from '@/config/site';
import Logo from './Logo';

export default function Footer() {
  const contacts = [
    SITE.phone && { icon: Phone, label: SITE.phone, href: `tel:${SITE.phone.replace(/\s/g, '')}` },
    SITE.email && { icon: Mail, label: SITE.email, href: `mailto:${SITE.email}` },
    SITE.address && { icon: MapPin, label: SITE.address },
  ].filter(Boolean);

  return (
    <footer className="relative mt-auto overflow-hidden bg-ink text-white/65">
      {/* Fine gold rule echoing the gopuram tiers */}
      <div aria-hidden className="h-1 bg-[linear-gradient(90deg,transparent,rgb(224_165_38/0.7),transparent)]" />
      <div className="container-page grid gap-10 py-16 sm:grid-cols-2 lg:grid-cols-6">
        <div className="sm:col-span-2">
          <Logo light />
          <p className="mt-5 max-w-sm text-sm leading-relaxed">
            Madras Auction lists bank auction properties, vehicles, machinery and gold from banks and lenders across Chennai and Tamil Nadu,
            with reserve prices, EMD details and auction dates in one place.
          </p>
          <ul className="mt-6 space-y-2.5 text-sm">
            {contacts.map(({ icon: Icon, label, href }) => (
              <li key={label} className="flex items-center gap-2.5">
                <Icon className="size-4 text-accent-300" />
                {href ? <a href={href} className="transition-colors hover:text-white">{label}</a> : label}
              </li>
            ))}
            <li>
              <Link to={PATHS.contact} className="group inline-flex items-center gap-1.5 font-medium text-accent-300 hover:text-accent-200">
                Send us a message<ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
              </Link>
            </li>
          </ul>
        </div>
        {FOOTER_LINKS.map((col) => (
          <nav key={col.title} aria-label={`Footer: ${col.title}`}>
            <h2 className="text-sm font-semibold text-white">{col.title}</h2>
            <ul className="mt-4 space-y-2.5 text-sm">
              {col.links.map((l) => <li key={l.to}><Link to={l.to} className="transition-colors hover:text-white">{l.label}</Link></li>)}
            </ul>
          </nav>
        ))}
      </div>
      <div className="border-t border-white/10">
        <div className="container-page flex flex-col gap-3 py-6 text-xs leading-relaxed lg:flex-row lg:items-start lg:justify-between">
          <p className="shrink-0">© {new Date().getFullYear()} {SITE.name}</p>
          <p className="max-w-3xl lg:text-right">
            {SITE.name} is a bank auction listing platform for Chennai and Tamil Nadu. Auctions are conducted by the respective banks and
            lenders: verify details in the bank&apos;s official sale notice before bidding.
          </p>
        </div>
      </div>
    </footer>
  );
}
