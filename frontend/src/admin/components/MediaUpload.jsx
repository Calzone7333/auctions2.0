import { useEffect, useId, useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { Button } from '@/components/ui';
import { adminService } from '../services/adminService';
import { useUploadAccess } from '../context/AdminSessionContext';

const MB = 1024 * 1024;
/** Same rules as backend/src/admin/admin.upload.js; the server checks the real file contents again. */
export const UPLOAD_KINDS = {
  images: { label: 'photo', maxBytes: 5 * MB, types: { 'image/jpeg': 'JPEG', 'image/png': 'PNG', 'image/webp': 'WebP', 'image/avif': 'AVIF', 'image/gif': 'GIF' } },
  notices: { label: 'sale notice', maxBytes: 15 * MB, types: { 'application/pdf': 'PDF', 'image/jpeg': 'JPEG', 'image/png': 'PNG', 'image/webp': 'WebP' } },
};
const BY_EXT = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', avif: 'image/avif', gif: 'image/gif', pdf: 'application/pdf' };

/** The type to send for a picked file (some systems leave File.type empty for AVIF), or an error message. */
export function checkUploadFile(kind, file) {
  const k = UPLOAD_KINDS[kind];
  const type = (file.type === 'image/jpg' ? 'image/jpeg' : file.type) || BY_EXT[file.name.split('.').pop()?.toLowerCase()] || '';
  const names = Object.values(k.types).join(', ');
  if (!k.types[type]) return { error: `Choose a ${names} file for the ${k.label}.` };
  if (file.size === 0) return { error: 'That file is empty.' };
  if (file.size > k.maxBytes) return { error: `That file is ${(file.size / MB).toFixed(1)} MB. A ${k.label} can be at most ${k.maxBytes / MB} MB.` };
  return { type };
}

/**
 * "Upload file" for a photo or sale notice. Stores the file on the server and hands back its /uploads/… link through
 * onUploaded(url); the link is saved with the form as usual. Images are previewed from the browser's own copy, because
 * the server serves an uploaded file only once a saved record links it.
 */
export function MediaUpload({ kind, onUploaded, className = '' }) {
  const k = UPLOAD_KINDS[kind];
  const access = useUploadAccess();
  const input = useRef(null);
  const msgId = useId();
  const [state, setState] = useState({ busy: false, progress: 0, error: null, done: null, preview: null });
  useEffect(() => () => { if (state.preview) URL.revokeObjectURL(state.preview); }, [state.preview]);

  const pick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // the same file can be picked again after an error
    if (!file || !access.canWrite || state.busy) return;
    const { type, error } = checkUploadFile(kind, file);
    if (error) return setState((s) => ({ ...s, error, done: null }));
    setState((s) => ({ ...s, busy: true, progress: 0, error: null, done: null }));
    try {
      const res = await adminService.uploadMedia(kind, file, { type, onProgress: (progress) => setState((s) => ({ ...s, progress })) });
      onUploaded?.(res.data.url, res.data);
      let preview = null;
      try { preview = type.startsWith('image/') ? URL.createObjectURL(file) : null; } catch { preview = null; } // a preview is optional
      setState({ busy: false, progress: 100, error: null, done: file.name, preview });
    } catch (err) {
      setState((s) => ({ ...s, busy: false, error: err.message || 'The upload failed. Try again.' }));
    }
  };

  return (
    <div className={`space-y-2 ${className}`}>
      <input ref={input} type="file" className="sr-only" tabIndex={-1} aria-hidden accept={[...Object.keys(k.types), ...(kind === 'images' ? ['.avif'] : [])].join(',')}
        onChange={pick} data-testid={`upload-input-${kind}`} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" size="sm" variant="outline" icon={Upload} disabled={!access.canWrite || state.busy}
          title={access.reason ?? undefined} aria-describedby={msgId} onClick={() => input.current?.click()}>
          {state.busy ? `Uploading… ${state.progress}%` : `Upload ${k.label} file`}
        </Button>
        <span className="text-xs text-slate-500">{Object.values(k.types).join(', ')} · up to {k.maxBytes / MB} MB</span>
      </div>
      <div id={msgId} aria-live="polite" className="text-sm">
        {state.error && <p role="alert" className="text-danger-600">{state.error}</p>}
        {state.done && <p className="text-success-700">Uploaded “{state.done}”. Save to keep it.</p>}
        {/* Only the upload-specific reason: why saving is off is already explained at the top of the page. */}
        {access.uploadsOff && <p className="text-xs text-slate-500">{access.reason}</p>}
      </div>
      {state.preview && <img src={state.preview} alt={`Preview of the uploaded ${k.label}`} className="h-28 w-auto rounded-lg border border-slate-200 object-cover" />}
    </div>
  );
}
