import { useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";

type Props = {
  title: string;
  busy: boolean;
  onClose: () => void;
  returnFocus: { current: HTMLElement | null };
  children: ReactNode;
  className?: string;
  embedded?: boolean;
};

function focusDialog(container: HTMLElement | null) {
  if (!container) return;
  const firstControl = container.querySelector<HTMLElement>(
    '[data-dialog-initial-focus], [autofocus], input:not([disabled]), select:not([disabled]), textarea:not([disabled])',
  );
  (firstControl ?? container.querySelector<HTMLElement>("h2"))?.focus();
}

export default function ActionDialog({
  title,
  busy,
  onClose,
  returnFocus,
  children,
  className,
  embedded = false,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const embeddedRef = useRef<HTMLElement>(null);
  const titleId = useId();
  const containerClassName = [
    "action-dialog",
    embedded ? "action-dialog--embedded" : "",
    className ?? "",
  ].filter(Boolean).join(" ");

  useEffect(() => {
    const dialog = dialogRef.current;
    const returnTarget = returnFocus.current;
    if (!embedded && dialog && !dialog.open) dialog.showModal();
    focusDialog(embedded ? embeddedRef.current : dialog);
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
  }, [returnFocus, embedded]);

  useEffect(() => {
    const container = embedded ? embeddedRef.current : dialogRef.current;
    const heading = container?.querySelector<HTMLElement>("h2");
    if (!container?.contains(document.activeElement) || document.activeElement === heading)
      focusDialog(container);
  }, [title, embedded]);

  function requestClose() {
    if (!busy) onClose();
  }

  const header = (
    <header className="action-dialog__header">
      <h2 id={titleId} tabIndex={-1}>
        {title}
      </h2>
      <button
        type="button"
        className="quiet action-dialog__close"
        aria-label={embedded ? "Fermer ce panneau" : "Fermer le dialogue"}
        disabled={busy}
        onClick={requestClose}
      >
        Fermer
      </button>
    </header>
  );

  if (embedded)
    return (
      <section
        ref={embeddedRef}
        className={containerClassName}
        aria-labelledby={titleId}
        onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        requestClose();
        }}
      >
        {header}
        {children}
      </section>
    );

  return (
    <dialog
      ref={dialogRef}
      className={containerClassName}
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
      {header}
      {children}
    </dialog>
  );
}
