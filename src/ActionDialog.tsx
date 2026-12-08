import { useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";

type Props = {
  title: string;
  busy: boolean;
  onClose: () => void;
  returnFocus: { current: HTMLElement | null };
  children: ReactNode;
};

function focusDialog(dialog: HTMLDialogElement | null) {
  if (!dialog) return;
  const firstControl = dialog.querySelector<HTMLElement>(
    '[autofocus], input:not([disabled]), select:not([disabled]), button:not([disabled])',
  );
  (firstControl ?? dialog.querySelector<HTMLElement>("h2"))?.focus();
}

export default function ActionDialog({
  title,
  busy,
  onClose,
  returnFocus,
  children,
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
        if (document.querySelector("dialog[open]")) return;
        if (returnTarget?.isConnected && !returnTarget.matches(":disabled"))
          returnTarget.focus();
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
      className="action-dialog"
      aria-labelledby={titleId}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        requestClose();
      }}
      onCancel={(event) => {
        event.preventDefault();
        requestClose();
      }}
    >
      <h2 id={titleId} tabIndex={-1}>
        {title}
      </h2>
      {children}
    </dialog>
  );
}
