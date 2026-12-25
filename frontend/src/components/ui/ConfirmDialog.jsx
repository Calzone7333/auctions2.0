import Modal from './Modal';
import Button from './Button';

/**
 * Asks before a consequential action. Stays open (and can't be dismissed) while `busy`.
 * <ConfirmDialog open title="Sign out everywhere?" message="…" confirmLabel="Sign out" tone="danger" busy={busy}
 *   onConfirm={…} onCancel={…} />
 */
export default function ConfirmDialog({ open, title, message, confirmLabel = 'Confirm', cancelLabel = 'Cancel', tone = 'default', busy = false, icon, onConfirm, onCancel }) {
  return (
    <Modal open={open} onClose={onCancel} title={title} description={message} icon={icon} role="alertdialog" dismissible={!busy}>
      <div className="mt-2 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>{cancelLabel}</Button>
        <Button type="button" variant={tone === 'danger' ? 'danger' : 'accent'} onClick={onConfirm} loading={busy}>
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}
