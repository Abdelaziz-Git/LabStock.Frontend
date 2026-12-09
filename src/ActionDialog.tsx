import { useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";

type Props = {
  title: string;
  busy: boolean;
  onClose: () => void;
  returnFocus: { current: HTMLElement | null };
  children: ReactNode;
  className?: string;
};

function focusDialog(dialog: HTMLDialogElement | null) {
  if (!dialog) return;
  const firstControl = dialog.querySelector<HTMLElement>(
    '[data-dialog-initial-focus], [autofocus], input:not([disabled]), select:not([disabled]), textarea:not([disabled])',
  );
  (firstControl ?? dialog.querySelector<HTMLElement>("h2"))?.focus();
}

export default function ActionDialog({
  title,
  busy,
  onClose,
  returnFocus,
  children,
  className,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    const returnTarget = returnFocus.current;
    if (dialog && !dialog.open) dialog.showModal();
    focusDialog(dialog);
    return () => {
      window.setTimeout(() => {
        const openDialogs = document.querySelectorAll("dialog[open]");
        const openDialog = openDialogs.item(openDialogs.length - 1);
        if (
          openDialog &&
          returnTarget?.isConnected &&
          returnTarget.closest("dialog[open]") !== openDialog
        )
          return;
        if (
          returnTarget?.isConnected &&
          !returnTarget.matches(":disabled") &&
          (!openDialog || returnTarget.closest("dialog[open]") === openDialog)
        )
          returnTarget.focus();
        else if (openDialog)
          openDialog.querySelector<HTMLElement>("h2")?.focus();
        else document.querySelector<HTMLElement>(".content h1")?.focus();
      }, 0);
    };
  }, [returnFocus]);

  useEffect(() => {
    focusDialog(dialogRef.current);
  }, [title]);

  function requestClose() {
    if (!busy) onClose();
  }

  return (
    <dialog
      ref={dialogRef}
      className={className ? `action-dialog ${className}` : "action-dialog"}
      aria-labelledby={titleId}
      aria-modal="true"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        requestClose();
      }}
      onCancel={(event) => {
        event.preventDefault();
        requestClose();
      }}
    >
      <header className="action-dialog__header">
        <h2 id={titleId} tabIndex={-1}>
          {title}
        </h2>
        <button
          type="button"
          className="quiet action-dialog__close"
          aria-label="Fermer le dialogue"
          disabled={busy}
          onClick={requestClose}
        >
          Fermer
        </button>
      </header>
      {children}
    </dialog>
  );
}
