import { useEffect } from 'react';

/**
 * Closes a popup (dropdown, menu) on a pointer press outside `ref` or on Escape.
 * onEscape lets the caller also move focus back to the trigger.
 */
export function useDismiss(ref, open, onClose, { onEscape } = {}) {
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (!ref.current?.contains(e.target)) onClose(); };
    const onKey = (e) => { if (e.key === 'Escape') { onClose(); onEscape?.(); } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown, { passive: true });
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [ref, open, onClose, onEscape]);
}
