import { useState, useEffect } from 'react';
import { FilePenLine, ShieldAlert } from 'lucide-react';
import { Button, Modal } from '../ui';

export function HandwritingConsentDialog({
  open,
  onClose,
  onSendAndRead,
  onEnterManually,
  busy = false,
}: {
  open: boolean;
  onClose: () => void;
  onSendAndRead: () => void;
  onEnterManually: () => void;
  busy?: boolean;
}) {
  const [consented, setConsented] = useState(false);

  useEffect(() => {
    if (open) setConsented(false);
  }, [open]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Read this handwriting with Google Cloud Vision?"
      maxWidth="max-w-md"
    >
      <div className="space-y-4">
        <div className="rounded-xl bg-primary-soft/60 border border-cyan-200 p-3.5 flex items-start gap-2.5 text-[13px] text-text">
          <ShieldAlert className="w-4 h-4 text-primary shrink-0 mt-0.5" />
          <p>
            To read handwriting, this photo is sent to Google’s Vision service. Printed documents
            never leave PRANA. Only the photo is sent, and PRANA keeps just the fields you confirm.
          </p>
        </div>

        <label className="flex items-start gap-2.5 rounded-lg border border-border p-3 text-[13px] text-text cursor-pointer">
          <input
            type="checkbox"
            checked={consented}
            onChange={(e) => setConsented(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-primary"
          />
          <span>I allow this image to be sent</span>
        </label>

        <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-border">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="secondary" onClick={onEnterManually} disabled={busy}>
            <FilePenLine className="w-4 h-4" /> Enter manually instead
          </Button>
          <Button onClick={onSendAndRead} disabled={!consented || busy}>
            {busy ? 'Sending…' : 'Send and read'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
