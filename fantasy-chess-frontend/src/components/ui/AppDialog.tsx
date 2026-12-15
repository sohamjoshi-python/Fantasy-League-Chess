import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

type AppDialogProps = {
  open: boolean
  onClose: () => void
  labelledBy?: string
  label?: string
  sheet?: boolean
  children: ReactNode
  className?: string
}

function isOutsideDialog(event: PointerEvent, dialog: HTMLDialogElement) {
  const box = dialog.getBoundingClientRect()
  return event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom
}

export function DialogClose({
  className,
  children = '✕',
  label = 'Close',
}: {
  className?: string
  children?: ReactNode
  label?: string
}) {
  return (
    <form method="dialog">
      <button type="submit" value="cancel" aria-label={label} className={className}>
        {children}
      </button>
    </form>
  )
}

export default function AppDialog({
  open,
  onClose,
  labelledBy,
  label,
  sheet = false,
  children,
  className = '',
}: AppDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const openRef = useRef(open)
  const onCloseRef = useRef(onClose)
  openRef.current = open
  onCloseRef.current = onClose

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) {
      try {
        dialog.showModal()
      } catch {
        document.querySelectorAll('dialog[open]').forEach((node) => {
          if (node !== dialog) (node as HTMLDialogElement).close()
        })
        try {
          dialog.showModal()
        } catch {
          dialog.show()
        }
      }
    }
    if (!open && dialog.open) dialog.close()
  }, [open])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    const handleClose = () => {
      dialog.returnValue = ''
      if (openRef.current) onCloseRef.current()
    }

    dialog.addEventListener('close', handleClose)

    const supportsClosedBy = 'closedBy' in HTMLDialogElement.prototype
    let pressedOutside = false
    const onPointerDown = (event: PointerEvent) => {
      pressedOutside = isOutsideDialog(event, dialog)
    }
    const onPointerUp = (event: PointerEvent) => {
      if (pressedOutside && isOutsideDialog(event, dialog)) dialog.close()
    }

    if (!supportsClosedBy) {
      dialog.addEventListener('pointerdown', onPointerDown)
      dialog.addEventListener('pointerup', onPointerUp)
    }

    return () => {
      dialog.removeEventListener('close', handleClose)
      dialog.removeEventListener('pointerdown', onPointerDown)
      dialog.removeEventListener('pointerup', onPointerUp)
      // Strict Mode runs this cleanup and then the effect again on the same
      // dialog. Closing here fires a close event that arrives after the dialog
      // has been shown again, which dismisses it immediately. Only close after
      // the dialog has actually left the page, so a removed modal cannot leave
      // the rest of the page inert.
      queueMicrotask(() => {
        if (!dialog.isConnected && dialog.open) dialog.close()
      })
    }
  }, [])

  const node = (
    <dialog
      ref={dialogRef}
      aria-labelledby={labelledBy}
      aria-label={labelledBy ? undefined : label}
      className={`app-dialog ${sheet ? 'app-dialog--sheet' : ''} ${className}`.trim()}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      {children}
    </dialog>
  )

  if (typeof document === 'undefined') return node
  return createPortal(node, document.body)
}
