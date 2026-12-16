import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../i18n'

/**
 * In-app confirmation dialog.
 *
 * The window uses `sandbox: true`, and a blocking `window.confirm` in a
 * sandboxed renderer goes through without showing a dialog on some platforms.
 * A deletion must never happen from a single click: the default focus sits on
 * "Annulla", Escape cancels and only the explicit confirm button proceeds.
 */
export function ConfirmDialog({
  title,
  message,
  confirmLabel = t("Elimina"),
  cancelLabel = t("Annulla"),
  onConfirm,
  onCancel
}: {
  title: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  onConfirm: () => void
  onCancel: () => void
}): React.JSX.Element {
  const cancelRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    cancelRef.current?.focus()
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onCancel()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onCancel])

  return createPortal(
    <div className="overlay confirm-overlay" onClick={onCancel}>
      <div
        className="confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
      >
        <h2>{title}</h2>
        <p className="confirm-message">{message}</p>
        <div className="confirm-actions">
          <button ref={cancelRef} type="button" className="ghost" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button type="button" className="danger" onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
