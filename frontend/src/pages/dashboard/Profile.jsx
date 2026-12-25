import { useEffect, useState } from 'react';
import { User, Phone, Mail, Save } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useAsync } from '@/hooks/useAsync';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { meService } from '@/services/authService';
import { validateFullName, validateMobile } from '@/utils/authValidation';
import { formatDate } from '@/utils/format';
import { Button, Card, ErrorState, FormAlert, Input, Skeleton } from '@/components/ui';
import { AuthErrorAlert, describeAuthError } from '@/components/auth/AuthNotices';
import { ACCOUNT_CHANGES_ENABLED, ACCOUNT_CHANGES_OFF_MESSAGE } from '@/config/features';

const localPhone = (p) => (p ? String(p).replace(/^\+91/, '') : '');

export default function Profile({ editable = ACCOUNT_CHANGES_ENABLED }) {
  useDocumentTitle('My profile');
  const { setUser } = useAuth();
  const { data, error, loading, reload } = useAsync(() => meService.profile(), []);
  const profile = data?.data;
  const [values, setValues] = useState({ fullName: '', phone: '' });
  const [fieldErrors, setFieldErrors] = useState({});
  const [alert, setAlert] = useState(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (profile) setValues({ fullName: profile.fullName ?? '', phone: localPhone(profile.phone) }); }, [profile]);

  // Mobile is optional. Blank keeps the stored number (the server never clears it), so a stored number can't be
  // removed here: say so instead of silently keeping it.
  const hadPhone = !!localPhone(profile?.phone);
  const phoneBlank = !values.phone.trim();
  const errors = {
    fullName: validateFullName(values.fullName),
    phone: phoneBlank ? (hadPhone ? 'To remove your mobile number, contact us. Leave it as it is to keep it.' : '') : validateMobile(values.phone),
  };
  const dirty = profile && (values.fullName.trim() !== (profile.fullName ?? '') || values.phone.replace(/\D/g, '').slice(-10) !== localPhone(profile.phone));
  const set = (k) => (e) => { setValues((v) => ({ ...v, [k]: e.target.value })); setSaved(false); setFieldErrors((f) => ({ ...f, [k]: '' })); };

  const onSubmit = async (e) => {
    e.preventDefault();
    if (!editable) return;
    if (errors.fullName || errors.phone || busy) { setFieldErrors(errors); return; }
    setBusy(true); setAlert(null); setSaved(false);
    try {
      const res = await meService.updateProfile(phoneBlank ? { fullName: values.fullName } : { fullName: values.fullName, phone: values.phone });
      setUser(res.data);
      setSaved(true);
    } catch (err) {
      const fe = {};
      for (const d of err.details ?? []) if (d.field in values) fe[d.field] = d.issue;
      if (err.code === 'PHONE_IN_USE') fe.phone = err.message;
      setFieldErrors(fe);
      setAlert(Object.keys(fe).length ? null : describeAuthError(err, { notDone: 'Your profile was not changed.' }));
    } finally {
      setBusy(false);
    }
  };

  if (error) return <ErrorState error={error} onRetry={reload} />;
  return (
    <div className="space-y-6">
      <div><h2 className="text-xl">My profile</h2><p className="text-sm text-slate-500">Your name and mobile number help banks and our team recognise you.</p></div>
      <Card className="p-6 sm:p-8">
        {loading ? <div className="space-y-4"><Skeleton className="h-16" /><Skeleton className="h-16" /><Skeleton className="h-16" /></div> : (
          <form onSubmit={onSubmit} noValidate className="space-y-5" aria-busy={busy}>
            {saved && <FormAlert tone="success" title="Profile updated">Your changes have been saved.</FormAlert>}
            <AuthErrorAlert alert={alert} />
            {!editable && <FormAlert tone="info" title="Profile editing isn't available yet">{ACCOUNT_CHANGES_OFF_MESSAGE}</FormAlert>}
            <fieldset disabled={busy || !editable} className="grid gap-5 sm:grid-cols-2">
              <Input label="Full name" name="fullName" icon={User} autoComplete="name" required maxLength={100} value={values.fullName} onChange={set('fullName')} error={fieldErrors.fullName} />
              <Input label="Mobile number (optional)" name="phone" type="tel" icon={Phone} autoComplete="tel-national" maxLength={16} inputMode="tel" value={values.phone} onChange={set('phone')} error={fieldErrors.phone} hint="10-digit Indian mobile number." />
              <Input label="Email address" name="email" icon={Mail} value={profile?.email ?? ''} readOnly disabled
                hint="Contact us to change your email address." />
            </fieldset>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-5">
              <p className="flex items-center gap-1.5 text-sm text-slate-500">
                {profile?.memberSince && <span>Member since {formatDate(profile.memberSince)}</span>}
              </p>
              {editable && <Button type="submit" icon={Save} loading={busy} disabled={busy || !dirty}>{busy ? 'Saving…' : 'Save changes'}</Button>}
            </div>
          </form>
        )}
      </Card>
    </div>
  );
}
