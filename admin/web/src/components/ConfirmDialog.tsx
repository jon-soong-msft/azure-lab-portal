import { useEffect, useId, useState } from 'react';
import type { ReactNode } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  Input,
  Spinner,
  makeStyles,
  tokens,
} from '@fluentui/react-components';

const useStyles = makeStyles({
  content: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalM },
  danger: {
    backgroundColor: tokens.colorStatusDangerBackground3,
    color: tokens.colorNeutralForegroundOnBrand,
    ':hover': { backgroundColor: tokens.colorStatusDangerBackground3Hover, color: tokens.colorNeutralForegroundOnBrand },
    ':hover:active': { backgroundColor: tokens.colorStatusDangerBackground3Pressed, color: tokens.colorNeutralForegroundOnBrand },
  },
});

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  children?: ReactNode;
  confirmLabel: string;
  /** Styles the confirm button as destructive. */
  danger?: boolean;
  /** When set, the user must type this exact text before confirming. */
  confirmText?: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** A modal confirmation; Escape and Cancel close it, Enter confirms when allowed. */
export function ConfirmDialog({ open, title, children, confirmLabel, danger, confirmText, busy, onConfirm, onCancel }: ConfirmDialogProps) {
  const styles = useStyles();
  const [typed, setTyped] = useState('');
  const formId = useId();

  useEffect(() => {
    if (!open) setTyped('');
  }, [open]);

  const canConfirm = !busy && (confirmText === undefined || typed === confirmText);

  return (
    <Dialog
      open={open}
      modalType="modal"
      onOpenChange={(_, data) => {
        if (!data.open && !busy) onCancel();
      }}
    >
      <DialogSurface>
        <form
          id={formId}
          onSubmit={(event) => {
            event.preventDefault();
            if (canConfirm) onConfirm();
          }}
        >
          <DialogBody>
            <DialogTitle>{title}</DialogTitle>
            <DialogContent className={styles.content}>
              {children}
              {confirmText !== undefined && (
                <Field
                  label={
                    <>
                      Type <strong>{confirmText}</strong> to confirm
                    </>
                  }
                  required
                >
                  <Input value={typed} autoComplete="off" spellCheck={false} onChange={(_, data) => setTyped(data.value)} />
                </Field>
              )}
            </DialogContent>
            <DialogActions>
              <Button appearance="secondary" onClick={onCancel} disabled={busy}>
                Cancel
              </Button>
              <Button
                type="submit"
                appearance="primary"
                className={danger ? styles.danger : undefined}
                disabled={!canConfirm}
                icon={busy ? <Spinner size="tiny" aria-hidden="true" /> : undefined}
              >
                {confirmLabel}
              </Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}
