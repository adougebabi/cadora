import { useRef, type ComponentProps, type ReactElement, type ReactNode, type RefObject } from 'react'
import { Action } from '@/components/patterns/action'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { fitFormPopup } from '@/components/ui/form-popup'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import { useIsDesktop } from '@/lib/use-desktop'
import { cn } from '@/lib/utils'

const modalSizes = {
  sm: 'sm:max-w-md',
  md: 'sm:max-w-lg',
  lg: 'sm:max-w-xl',
  xl: 'sm:max-w-[calc(100%-2rem)] md:max-w-4xl',
} as const

export function ModalDialog({
  open,
  onOpenChange,
  handle,
  trigger,
  title,
  description,
  size = 'md',
  role = 'dialog',
  showCloseButton = true,
  initialFocus,
  footer,
  className,
  bodyClassName,
  children,
}: {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  handle?: ComponentProps<typeof Dialog>['handle']
  trigger?: ReactElement
  title: ReactNode
  description?: ReactNode
  size?: keyof typeof modalSizes
  role?: 'dialog' | 'alertdialog'
  showCloseButton?: boolean
  initialFocus?: RefObject<HTMLElement | null>
  footer?: ReactNode
  className?: string
  bodyClassName?: string
  children?: ReactNode
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} handle={handle}>
      {trigger && <DialogTrigger render={trigger} />}
      <DialogContent
        role={role}
        showCloseButton={showCloseButton}
        initialFocus={initialFocus}
        className={cn(
          'max-h-[90dvh] min-w-0 overflow-y-auto overscroll-contain rounded-(--ui-radius-card)',
          modalSizes[size],
          className,
        )}
      >
        <DialogHeader className={cn(showCloseButton && 'pr-10')}>
          <DialogTitle className="[overflow-wrap:anywhere]">{title}</DialogTitle>
          {description && (
            <DialogDescription className="[overflow-wrap:anywhere]">{description}</DialogDescription>
          )}
        </DialogHeader>
        {children && <div className={cn('min-w-0 space-y-3', bodyClassName)}>{children}</div>}
        {footer && <DialogFooter>{footer}</DialogFooter>}
      </DialogContent>
    </Dialog>
  )
}

export function ConfirmDialog({
  open,
  onOpenChange,
  trigger,
  title,
  description,
  error,
  confirmLabel,
  cancelLabel = '取消',
  variant = 'destructive',
  busy = false,
  onConfirm,
  children,
}: {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  trigger?: ReactElement
  title: ReactNode
  description?: ReactNode
  error?: string | null
  confirmLabel: string
  cancelLabel?: string
  variant?: 'primary' | 'destructive'
  busy?: boolean
  onConfirm: () => void
  children?: ReactNode
}) {
  const cancelRef = useRef<HTMLButtonElement>(null)

  return (
    <ModalDialog
      open={open}
      onOpenChange={(next) => {
        if (busy && !next) return
        onOpenChange?.(next)
      }}
      trigger={trigger}
      title={title}
      description={description}
      size="sm"
      role="alertdialog"
      showCloseButton={false}
      initialFocus={cancelRef}
      footer={
        <>
          <Action
            ref={cancelRef}
            variant="secondary"
            size="responsive"
            disabled={busy}
            onClick={() => onOpenChange?.(false)}
          >
            {cancelLabel}
          </Action>
          <Action
            variant={variant}
            size="responsive"
            busy={busy}
            onClick={onConfirm}
            className="sm:ms-auto"
          >
            {confirmLabel}
          </Action>
        </>
      }
    >
      {children}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </ModalDialog>
  )
}

export function FormOverlay({
  open,
  onOpenChange,
  onOpenChangeComplete,
  trigger,
  title,
  description,
  mode = 'auto',
  size = 'sm',
  footer,
  className,
  children,
}: {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  onOpenChangeComplete?: (open: boolean) => void
  trigger?: ReactElement
  title: ReactNode
  description?: ReactNode
  mode?: 'auto' | 'dialog' | 'sheet'
  size?: 'sm' | 'md' | 'lg'
  footer?: ReactNode
  className?: string
  children: ReactNode
}) {
  const desktop = useIsDesktop('(min-width: 768px)')
  const useDialog = mode === 'dialog' || (mode === 'auto' && desktop)

  if (useDialog) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange} onOpenChangeComplete={onOpenChangeComplete}>
        {trigger && <DialogTrigger render={trigger} />}
        <DialogContent
          ref={fitFormPopup}
          className={cn(
            'form-popup-dialog flex flex-col gap-0 overflow-clip rounded-(--ui-radius-card) p-0',
            modalSizes[size],
            className,
          )}
        >
          <DialogHeader className="shrink-0 border-b border-border/60 px-6 pt-5 pb-3 pr-12">
            <DialogTitle className="[overflow-wrap:anywhere]">{title}</DialogTitle>
            {description && (
              <DialogDescription className="[overflow-wrap:anywhere]">{description}</DialogDescription>
            )}
          </DialogHeader>
          <div className="form-popup-body space-y-4 px-6 py-5">{children}</div>
          {footer && (
            <DialogFooter className="shrink-0 border-t border-border/60 px-6 py-3.5 [&>button]:w-full sm:[&>button]:w-auto">
              {footer}
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    )
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange} onOpenChangeComplete={onOpenChangeComplete}>
      {trigger && <SheetTrigger render={trigger} />}
      <SheetContent
        ref={fitFormPopup}
        side="bottom"
        className={cn(
          'form-popup-sheet mx-auto w-full max-w-lg gap-0 overflow-clip rounded-t-(--ui-radius-card)',
          className,
        )}
      >
        <SheetHeader className="shrink-0 border-b border-border/60 px-5 pt-5 pb-3 pr-12">
          <SheetTitle className="[overflow-wrap:anywhere]">{title}</SheetTitle>
          {description && (
            <SheetDescription className="[overflow-wrap:anywhere]">{description}</SheetDescription>
          )}
        </SheetHeader>
        <div
          className="form-popup-body space-y-4 px-5 py-4"
          style={footer ? undefined : { paddingBottom: 'max(var(--ui-space-16), env(safe-area-inset-bottom))' }}
        >
          {children}
        </div>
        {footer && (
          <div
            data-slot="sheet-footer"
            className="flex shrink-0 flex-row gap-(--ui-space-12) px-5 pt-3"
            style={{ paddingBottom: 'max(var(--ui-space-12), env(safe-area-inset-bottom))' }}
          >
            {footer}
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}

export function SideSheet({
  open,
  onOpenChange,
  trigger,
  title,
  description,
  side: sideProp,
  modal,
  overlayClassName,
  className,
  children,
  footer,
}: {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  trigger?: ReactElement
  title: ReactNode
  description?: ReactNode
  /** Actions pinned under the scrolling body (Cadora Iris B 25). */
  footer?: ReactNode
  side?: 'right' | 'bottom'
  modal?: boolean | 'trap-focus'
  overlayClassName?: string
  className?: string
  children: ReactNode
}) {
  // Cadora Iris: on phones a side panel rises from the bottom like every other sheet (B 27 运行明细).
  const desktop = useIsDesktop('(min-width: 768px)')
  const side = sideProp ?? (desktop ? 'right' : 'bottom')
  return (
    <Sheet open={open} onOpenChange={onOpenChange} modal={modal}>
      {trigger && <SheetTrigger render={trigger} />}
      <SheetContent
        side={side}
        overlayClassName={overlayClassName}
        className={cn(
          'gap-0 overflow-clip',
          side === 'bottom'
            ? 'mx-auto max-h-[88dvh] w-full max-w-lg rounded-t-(--ui-radius-card)'
            : 'sm:max-w-md',
          className,
        )}
      >
        <SheetHeader className="shrink-0 border-b border-border/60 px-5 pt-5 pb-3 pr-12">
          <SheetTitle className="truncate">{title}</SheetTitle>
          {description && (
            <SheetDescription className="[overflow-wrap:anywhere]">{description}</SheetDescription>
          )}
        </SheetHeader>
        <div
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4"
          style={side === 'bottom' ? { paddingBottom: 'max(var(--ui-space-16), env(safe-area-inset-bottom))' } : undefined}
        >
          {children}
        </div>
        {footer && (
          <div data-slot="sheet-footer" className="flex shrink-0 justify-end gap-(--ui-space-12) px-5 pt-(--ui-space-12)"
            style={{ paddingBottom: 'max(var(--ui-space-16), env(safe-area-inset-bottom))' }}>
            {footer}
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}
