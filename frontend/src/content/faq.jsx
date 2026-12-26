import { Link } from 'react-router-dom';
import { PATHS } from '@/config/site';
import { PRICING, hasPrices } from '@/config/pricing';

/** FAQ content, shared by the FAQ page and the homepage (FAQ section + FAQPage structured data). */
const L = ({ to, children }) => <Link to={to} className="font-medium text-brand-600 hover:underline">{children}</Link>;

export const FAQ_GROUPS = [
  {
    id: 'auctions', title: 'Auctions and Madras Auction',
    items: [
      { q: 'What is Madras Auction?', a: <>Madras Auction is a bank auction listing platform for Chennai and Tamil Nadu. It brings property, vehicle, machinery and gold auctions from banks and lenders together in one place, so you can search by city, bank, category, reserve price and auction date. See <L to={PATHS.about}>About us</L>.</> },
      { q: 'Who conducts the auctions listed on Madras Auction?', a: "The bank or lender named in each listing conducts its auction, usually on the e-auction portal given in its sale notice. Madras Auction helps you discover the listing, compare the key details and reach the official notice." },
      { q: 'Where do the listings come from?', a: "From banks' public auction notices. Each listing shows what the notice records: reserve price, EMD, dates and property details, so you can compare auctions quickly and then read the full notice." },
      { q: 'What do "Upcoming", "Live now", "Past" and "Date TBC" mean?', a: <>They are worked out from the auction date in Indian Standard Time. <strong>Upcoming</strong>: the auction date is ahead. <strong>Live now</strong>: today is between the start and end times. <strong>Past</strong>: the date has passed. <strong>Date TBC</strong>: the record has no auction date yet.</> },
      { q: 'Can I see the result of a past auction?', a: <>Banks publish results separately from their sale notices, so <L to={PATHS.results}>Past auctions</L> shows each property with its reserve price and auction date. For the outcome of a specific auction, contact the bank named in the listing.</> },
      { q: 'Why do some listings show a representative image?', a: "When a bank's notice has no usable photo, we show a picture of the property type, clearly labelled \"Representative image\", so you can still scan listings at a glance. The sale notice describes the actual property." },
    ],
  },
  {
    id: 'emd', title: 'EMD and payments',
    items: [
      { q: 'What is the EMD?', a: 'The earnest money deposit is a refundable amount you pay to the bank to take part in the auction. The amount and the deadline are in the sale notice and on the property page.' },
      { q: 'How do I pay the EMD?', a: "As the bank's sale notice instructs: usually through the e-auction portal or by bank transfer to the account given in the notice. Always pay EMD directly to the bank." },
      { q: 'Do I get my EMD back if I lose?', a: "Unsuccessful bidders' EMD is refunded by the bank, without interest, as set out in the notice. If you win, it's adjusted against the sale price." },
      { q: 'What happens after I win?', a: 'You pay the balance in the stages and within the deadlines in the notice. Missing a deadline can mean forfeiting what you have paid. After full payment, the bank issues a sale certificate.' },
    ],
  },
  {
    id: 'legal', title: 'Legal checks and possession',
    items: [
      { q: 'How do I check the title of an auction property?', a: <>Bank sales are generally on an "as is where is, as is what is" basis, so verify the title, possession and any dues before you bid. A lawyer can review the documents for you; our <L to={PATHS.guide}>Buyer's guide</L> lists the key checks.</> },
      { q: 'What is the difference between physical and symbolic possession?', a: 'With physical possession the bank holds the property and can hand it over. With symbolic possession the bank has legal possession but the property may still be occupied, so getting vacant possession can take time and legal steps.' },
      { q: 'Who pays outstanding dues such as property tax or maintenance?', a: "Usually the buyer, unless the notice says otherwise. Ask the bank which dues it knows of, and check with the local authority and the society." },
    ],
  },
  {
    id: 'account', title: 'Your Madras Auction account',
    items: [
      { q: 'Do I need an account to browse?', a: 'No. Searching and viewing listings is free and needs no account.' },
      { q: 'What does an account add?', a: <>Saving properties to your dashboard and managing your profile. Account features are switched on only when the secure sign-in service is ready; the <L to={PATHS.register}>Register</L> page tells you if they aren't available yet.</> },
      { q: 'Where do I place bids?', a: "On the bank's e-auction portal named in the sale notice. Register there before the EMD deadline; your bids and results are kept in your account on that portal." },
      { q: 'Is there a paid plan?', a: <>Browsing and searching listings is free. Subscription plans are available for buyers who follow auctions closely; {hasPrices(PRICING) ? <>prices are on the <L to={PATHS.pricing}>Pricing</L> page.</> : <>rates are being finalised, so please <L to={`${PATHS.contact}?subject=general`}>contact us for subscription details</L>. The <L to={PATHS.pricing}>Pricing</L> page has the plan options.</>}</> },
    ],
  },
];


/** Questions shown on the homepage: [groupId, question index]. */
const HOME_PICKS = [['auctions', 0], ['auctions', 1], ['emd', 0], ['legal', 1], ['account', 3]];
export const HOME_FAQ = HOME_PICKS.map(([g, i]) => FAQ_GROUPS.find((x) => x.id === g)?.items[i]).filter(Boolean);

/** Plain text of an answer (JSX or string), for search and structured data. */
export const faqText = (node) => (typeof node === 'string' ? node : Array.isArray(node) ? node.map(faqText).join('') : node?.props ? faqText(node.props.children) : '');
