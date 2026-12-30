import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, ShieldCheck } from 'lucide-react';
import { authService } from '@/services/authService';
import Input from '@/components/ui/Input';

/**
 * The security picture on sign-in and registration (same rules as the other Madras Auction application:
 * 6 characters, valid 5 minutes, one try). Each picture can be checked once, so the form calls reload() after
 * every failed submit. `enabled` false (feature switched off) → no request is made.
 */
export function useCaptcha(enabled = true) {
  const [state, setState] = useState({ id: '', image: '', loading: enabled, error: false });
  const [answer, setAnswer] = useState('');
  const seq = useRef(0);

  const reload = useCallback(async () => {
    const mine = ++seq.current;
    setAnswer('');
    setState((s) => ({ ...s, loading: true, error: false }));
    try {
      const res = await authService.captcha();
      if (mine === seq.current) setState({ id: res?.data?.id ?? '', image: res?.data?.image ?? '', loading: false, error: !res?.data?.id });
    } catch {
      if (mine === seq.current) setState({ id: '', image: '', loading: false, error: true });
    }
  }, []);

  useEffect(() => { if (enabled) reload(); }, [enabled, reload]);

  return {
    ...state,
    answer,
    setAnswer,
    reload,
    /** Body fields for POST /auth/login and /auth/register. */
    payload: () => ({ captchaId: state.id, captchaAnswer: answer.trim() }),
    ready: Boolean(state.id) && answer.trim().length > 0,
  };
}

export default function CaptchaField({ captcha, error, disabled }) {
  const imgAlt = 'Security picture: type the characters you see';
  return (
    <div>
      <div className="mb-1.5 flex items-center gap-1.5 text-sm font-medium text-slate-700">
        <ShieldCheck className="size-4 text-slate-400" aria-hidden />
        Security check<span aria-hidden className="text-danger-600"> *</span>
      </div>
      <div className="flex items-center gap-2">
        <div className="flex h-[50px] w-[160px] shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-300 bg-white" aria-live="polite">
          {captcha.image && !captcha.loading
            ? <img src={captcha.image} alt={imgAlt} width={160} height={50} draggable={false} data-testid="captcha-image" />
            : <span className="text-xs text-slate-500">{captcha.error ? "Couldn't load" : 'Loading…'}</span>}
        </div>
        <button type="button" onClick={captcha.reload} disabled={disabled || captcha.loading}
          className="inline-flex size-10 items-center justify-center rounded-lg border border-slate-300 text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
          aria-label="Show a new security picture" title="New picture">
          <RefreshCw className={captcha.loading ? 'size-4 animate-spin' : 'size-4'} aria-hidden />
        </button>
      </div>
      <Input className="mt-2" label="Characters in the picture" name="captchaAnswer" autoComplete="off" autoCapitalize="none" spellCheck={false}
        maxLength={20} required value={captcha.answer} onChange={(e) => captcha.setAnswer(e.target.value)} disabled={disabled}
        error={error || (captcha.error ? "The security picture couldn't be loaded. Select the refresh button to try again." : '')}
        hint="Not case-sensitive. A new picture is shown after each try." />
    </div>
  );
}
