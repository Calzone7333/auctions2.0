import { useRef, useState } from 'react';
import { Mail, Phone, MapPin, User, Send, HelpCircle, BookOpen, Workflow, Landmark, MessageSquare } from 'lucide-react';
import PageHero from '@/components/layout/PageHero';
import { PATHS, SITE } from '@/config/site';
import { useAsync } from '@/hooks/useAsync';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useForm } from '@/hooks/useForm';
import { fieldErrorsFrom } from '@/utils/apiErrors';
import { contactService } from '@/services/authService';
import { SUBJECTS, validateContact } from '@/utils/contactValidation';
import { cn } from '@/utils/format';
import { Button, Card, FormAlert, Input, Select } from '@/components/ui';
import { FieldMessage, fieldClass } from '@/components/ui/Input';
import { Callout, LinkCard } from '@/components/content/Content';

const EMPTY = { name: '', email: '', phone: '', subject: '', message: '', website: '' };
const FIELDS = ['name', 'email', 'phone', 'subject', 'message'];
const NOT_SENT = 'Your message was not sent.';

function describeError(err) {
  const fieldErrors = fieldErrorsFrom(err, FIELDS);
  if (err.network) return { fieldErrors, alert: { title: "Can't reach the AuctionHub server", body: `Check your connection and try again. ${NOT_SENT}` } };
  switch (err.status) {
    case 400: return { fieldErrors, alert: { title: Object.keys(fieldErrors).length ? 'Please check the highlighted fields' : "Your message couldn't be sent", body: Object.keys(fieldErrors).length ? null : err.message } };
    case 403: return { fieldErrors, alert: { title: "Your message couldn't be sent", body: `${err.message} ${NOT_SENT}` } };
    case 404: return { fieldErrors, alert: { tone: 'warning', title: "The contact form isn't available", body: `The contact service isn't enabled on the server. ${NOT_SENT}` } };
    case 429: return { fieldErrors, alert: { title: 'Too many messages', body: err.message || 'Please wait and try again later.' } };
    case 503: return { fieldErrors, alert: { tone: 'warning', title: 'Message not sent', body: err.message || NOT_SENT } };
    default: return { fieldErrors, alert: { title: 'Something went wrong', body: `Please try again later. ${NOT_SENT}` } };
  }
}

function ContactForm({ available }) {
  const [alert, setAlert] = useState(null);
  const [sent, setSent] = useState(null);
  const startedAt = useRef(Date.now());

  const form = useForm({
    initialValues: EMPTY,
    validate: validateContact,
    onSubmit: async (values) => {
      setAlert(null);
      try {
        const res = await contactService.send({ ...values, startedAt: startedAt.current });
        setSent(res?.data?.message ?? 'Your message has been sent.');
        form.reset(EMPTY);
      } catch (err) {
        const d = describeError(err);
        form.setServerErrors(d.fieldErrors); setAlert(d.alert);
      }
    },
  });
  const { values, errorFor, submitting: sending } = form;
  const set = (k) => form.field(k).onChange;
  const blur = (k) => form.field(k).onBlur;

  if (sent) {
    return (
      <div className="space-y-5">
        <FormAlert tone="success" title="Message sent">{sent}</FormAlert>
        <Button variant="outline" onClick={() => { setSent(null); form.reset(EMPTY); startedAt.current = Date.now(); }}>Send another message</Button>
      </div>
    );
  }

  return (
    <form onSubmit={form.handleSubmit} noValidate aria-busy={sending} className="space-y-4">
      {available === false && (
        <FormAlert tone="warning" title="Messages can't be delivered yet">
          The contact form isn't connected to a support mailbox yet, so messages can't be sent from here. You'll see a clear message if sending fails; nothing is sent or stored.
        </FormAlert>
      )}
      {alert && <FormAlert tone={alert.tone ?? 'error'} title={alert.title}>{alert.body}</FormAlert>}
      <fieldset disabled={sending} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Your name" name="name" icon={User} autoComplete="name" required maxLength={100} value={values.name} onChange={set('name')} onBlur={blur('name')} error={errorFor('name')} />
          <Input label="Email address" name="email" type="email" icon={Mail} autoComplete="email" required maxLength={254} inputMode="email" autoCapitalize="none" spellCheck={false}
            value={values.email} onChange={set('email')} onBlur={blur('email')} error={errorFor('email')} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Mobile number (optional)" name="phone" type="tel" icon={Phone} autoComplete="tel-national" maxLength={16} inputMode="tel" placeholder="98765 43210"
            value={values.phone} onChange={set('phone')} onBlur={blur('phone')} error={errorFor('phone')} />
          <Select label="Subject" name="subject" required value={values.subject} onChange={set('subject')} onBlur={blur('subject')} error={errorFor('subject')}
            options={[{ value: '', label: 'Choose a subject', disabled: true }, ...SUBJECTS]} />
        </div>
        <div>
          <label htmlFor="contact-message" className="mb-1.5 block text-sm font-medium text-slate-700">Message<span aria-hidden className="text-danger-600"> *</span></label>
          <textarea id="contact-message" name="message" rows={6} required maxLength={3000} value={values.message} onChange={set('message')} onBlur={blur('message')}
            aria-invalid={!!errorFor('message')} aria-describedby="contact-message-msg"
            className={cn(fieldClass, 'resize-y', errorFor('message') && 'border-danger-600 focus:border-danger-600 focus:ring-danger-600/20')}
            placeholder="How can we help? If it's about a listing, include the property ID." />
          <FieldMessage id="contact-message-msg" error={errorFor('message')} hint={`${values.message.trim().length} / 3,000 characters`} />
        </div>
        {/* Honeypot: hidden from people and screen readers; bots that fill it are rejected by the server. */}
        <div aria-hidden className="absolute -left-[9999px] h-px w-px overflow-hidden">
          <label htmlFor="contact-website">Website</label>
          <input id="contact-website" name="website" type="text" tabIndex={-1} autoComplete="off" value={values.website} onChange={set('website')} />
        </div>
      </fieldset>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-slate-500">We use your details only to reply to this message.</p>
        <Button type="submit" variant="accent" icon={Send} loading={sending} disabled={sending}>{sending ? 'Sending…' : 'Send message'}</Button>
      </div>
    </form>
  );
}

export default function Contact() {
  useDocumentTitle('Contact us');
  const status = useAsync(() => contactService.status(), []);
  const available = status.data?.data?.available ?? (status.error?.status === 404 ? false : undefined);

  const channels = [
    SITE.email && { icon: Mail, label: 'Email', value: SITE.email, href: `mailto:${SITE.email}` },
    SITE.phone && { icon: Phone, label: 'Phone', value: SITE.phone, href: `tel:${SITE.phone.replace(/\s/g, '')}` },
    SITE.address && { icon: MapPin, label: 'Address', value: SITE.address },
  ].filter(Boolean);

  return (
    <>
      <PageHero title="Contact us" description="Questions about AuctionHub, a listing or your account? Send us a message." crumbs={[{ label: 'Contact us' }]} image="contact" />
      <div className="container-page section grid gap-8 lg:grid-cols-[1fr_360px]">
        <Card className="p-6 sm:p-8">
          <h2 className="flex items-center gap-2 text-xl"><MessageSquare className="size-5 text-accent-500" />Send a message</h2>
          <p className="mt-1 mb-6 text-sm text-slate-500">Fields marked * are required.</p>
          <ContactForm available={available} />
        </Card>

        <aside className="space-y-6">
          <Card className="p-6">
            <h2 className="text-base">Other ways to reach us</h2>
            {channels.length ? (
              <ul className="mt-4 space-y-3">
                {channels.map(({ icon: Icon, label, value, href }) => (
                  <li key={label} className="flex gap-3">
                    <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-700"><Icon className="size-4" /></span>
                    <div className="min-w-0"><p className="text-xs text-slate-500">{label}</p>{href ? <a href={href} className="text-sm font-medium break-words text-brand-700 hover:underline">{value}</a> : <p className="text-sm font-medium text-brand-950">{value}</p>}</div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-slate-600">A support email address and phone number haven't been published yet. Please use the form for now.</p>
            )}
          </Card>
          <Callout title="Questions about a specific property?">
            For inspection visits, the EMD, documents or the auction itself, contact the bank's authorised officer named in the sale notice. Only the bank can answer for its auction.
          </Callout>
          <div className="space-y-3">
            <LinkCard to={PATHS.faq} icon={HelpCircle} title="FAQ" description="Quick answers to common questions" />
            <LinkCard to={PATHS.howItWorks} icon={Workflow} title="How it works" description="The auction process, step by step" />
            <LinkCard to={PATHS.guide} icon={BookOpen} title="Buyer's guide" description="Checks to make before you bid" />
            <LinkCard to={PATHS.banks} icon={Landmark} title="Browse by bank" description="Find listings from a particular bank" />
          </div>
        </aside>
      </div>
    </>
  );
}
