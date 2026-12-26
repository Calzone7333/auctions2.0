import { Search, FileText, Eye, Wallet, Gavel, BadgeIndianRupee, ScrollText, ArrowRight, HelpCircle, BookOpen } from 'lucide-react';
import PageHero from '@/components/layout/PageHero';
import { PATHS } from '@/config/site';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { Button, SectionHeading } from '@/components/ui';
import { Callout, CtaBand, LinkCard, StepList } from '@/components/content/Content';
import { GavelBankIllustration } from '@/components/content/Illustrations';

const STEPS = [
  { icon: Search, title: 'Find a property on Madras Auction', body: 'Search by city, bank, property type, reserve price or auction date. Each listing shows the reserve price, EMD, auction date (IST) and the bank running the sale.' },
  { icon: FileText, title: "Read the bank's sale notice", body: "The sale notice is the official document. It sets out the reserve price, EMD, bid increment, inspection date, the e-auction website and the terms. Where Madras Auction has the notice, it's linked on the property page; if anything differs, the notice is what counts." },
  { icon: Eye, title: 'Inspect the property and check the title', body: 'Visit on the inspection date given in the notice. Check the title documents, the possession status, and any dues such as property tax, maintenance or utility arrears. Properties are usually sold "as is where is".' },
  { icon: Wallet, title: "Register and pay the EMD on the bank's portal", body: "Register on the e-auction website named in the notice, upload your KYC documents and pay the earnest money deposit (EMD) before the deadline. Many portals also need a digital signature certificate. You don't pay any EMD through Madras Auction." },
  { icon: Gavel, title: "Bid on the bank's e-auction website", body: 'At the scheduled time, bid online at or above the reserve price, in multiples of the bid increment. The highest valid bid when the auction closes usually wins, subject to confirmation by the bank.' },
  { icon: BadgeIndianRupee, title: 'Pay the balance', body: 'The winning bidder pays the balance in the stages and within the deadlines set in the notice. Missing a deadline can mean forfeiting the amount already paid. Unsuccessful bidders get their EMD back from the bank.' },
  { icon: ScrollText, title: 'Receive the sale certificate', body: 'After full payment, the bank issues a sale certificate. You then register it and pay stamp duty and registration charges as required by the state.' },
];

export default function HowItWorks() {
  useDocumentTitle('How bank auctions work', 'How bank e-auctions work in India, step by step: finding a listing, checking the sale notice, paying the EMD, bidding and completing the sale.');
  return (
    <>
      <PageHero
        title="How bank property auctions work"
        description="From finding a listing to receiving the sale certificate. Madras Auction helps you discover auctions; the bidding and every payment happen with the bank."
        crumbs={[{ label: 'How it works' }]}
        image="how-it-works"
      />
      <div className="container-page section grid gap-12 lg:grid-cols-[1fr_340px]">
        <div>
          <SectionHeading eyebrow="Seven steps" title="From listing to sale certificate" />
          <StepList items={STEPS} />
        </div>
        <aside className="space-y-6 lg:sticky lg:top-24 lg:self-start">
          <GavelBankIllustration className="mx-auto w-full max-w-xs" />
          <Callout title="Who runs each auction">
            Each auction is conducted by the bank or lender named in the listing, on the e-auction portal given in its sale notice. Madras Auction helps you find it and compare the details first.
          </Callout>
          <Callout title="Dates are in Indian Standard Time">
            Auction dates and times on Madras Auction are shown in IST, as published by the bank. Where the notice gives no time, we show the date only.
          </Callout>
        </aside>
      </div>
      <div className="container-page pb-16 space-y-10">
        <div className="grid gap-4 md:grid-cols-3">
          <LinkCard to={PATHS.guide} icon={BookOpen} title="Buyer's guide" description="Checks to make before you bid" />
          <LinkCard to={PATHS.faq} icon={HelpCircle} title="FAQ" description="EMD, possession, payments and more" />
          <LinkCard to={PATHS.upcoming} icon={Gavel} title="Upcoming auctions" description="Listings with auction dates ahead" />
        </div>
        <CtaBand title="Ready to look for a property?" description="Search listings from banks across the region, filtered the way you want.">
          <Button to={PATHS.auctions} variant="accent" icon={ArrowRight}>Browse auctions</Button>
          <Button to={PATHS.contact} variant="light">Ask us a question</Button>
        </CtaBand>
      </div>
    </>
  );
}
