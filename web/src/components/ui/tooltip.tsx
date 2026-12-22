import { presenceMotion } from '@/lib/motion'
import { useEffect, useId, useState } from "react"
import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip"
import { cn } from "cn"

function TooltipProvider({
  delay = 350,
  closeDelay = 220,
  children,
  ...props
}: TooltipPrimitive.Provider.Props) {
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delay={delay}
      closeDelay={closeDelay}
      {...props}
    >
      {children}
      <SharedHints delay={delay} closeDelay={closeDelay} />
    </TooltipPrimitive.Provider>
  )
}

function Tooltip({ ...props }: TooltipPrimitive.Root.Props) {
  return <TooltipPrimitive.Root data-slot="tooltip" {...props} />
}

function TooltipTrigger({ ...props }: TooltipPrimitive.Trigger.Props) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />
}

function TooltipContent({
  className,
  anchor,
  side = "top",
  sideOffset = 4,
  align = "center",
  alignOffset = 0,
  children,
  ...props
}: TooltipPrimitive.Popup.Props &
  Pick<
    TooltipPrimitive.Positioner.Props,
    "anchor" | "align" | "alignOffset" | "side" | "sideOffset"
  >) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Positioner
        anchor={anchor}
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
        className="isolate z-[100]"
      >
        <TooltipPrimitive.Popup
          role="tooltip"
          data-slot="tooltip-content"
            {...presenceMotion("anchor")}
          className={cn(
            "max-h-[min(60dvh,var(--available-height))] max-w-[min(22rem,calc(100vw-2rem))] overflow-y-auto rounded-md border bg-popover px-3 py-1.5 text-xs whitespace-pre-wrap text-popover-foreground [overflow-wrap:anywhere]",
            className
          )}
          {...props}
        >
          {children}
        </TooltipPrimitive.Popup>
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  )
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider }

type Hint = { anchor: HTMLElement; text: string; icon?: boolean }

// Accessible labels may sit beside an icon or deep inside a text row.
function hasVisibleText(element: Element): boolean {
  return Array.from(element.childNodes).some(node => {
    if (node.nodeType === Node.TEXT_NODE) return !!node.textContent?.trim()
    if (!(node instanceof HTMLElement) || node.matches(".sr-only, [hidden]")) return false
    return getComputedStyle(node).display !== "none" && hasVisibleText(node)
  })
}

function hintFor(target: Element): Hint | undefined {
  if (target.closest('[data-slot="tooltip-trigger"], [role="tooltip"]')) return
  const control = target.closest<HTMLElement>(
    'button, a[href], [role="button"], [role="tab"], [data-disabled-reason]'
  )
  const icon = control?.matches('[data-icon-only]') ||
    (!!control?.querySelector(':scope > svg') && !hasVisibleText(control))
  if (control?.matches(':disabled, [aria-disabled=true], [data-disabled]')) {
    const description = control.getAttribute("aria-describedby")
    const text = control.dataset.disabledReason ||
      (description && document.getElementById(description)?.textContent) ||
      control.title || (control.ariaBusy === "true" ? "正在处理，请稍候" : "当前状态下无法使用此操作")
    return { anchor: control, text, icon }
  }

  const label = target.closest<HTMLElement>("[data-icon-hint]")
  const hint = label?.querySelector(":scope > svg[aria-label]")?.ariaLabel
  if (label && hint) return { anchor: label, text: hint }

  const clipped = target.closest<HTMLElement>(
    '.truncate, .text-ellipsis, [class*="line-clamp-"], .rail-row-text small, [data-slot="select-value"]'
  )
  if (clipped && (clipped.scrollWidth > clipped.clientWidth || clipped.scrollHeight > clipped.clientHeight)) {
    // U-18 splits a filename across two siblings and keeps the original on their parent.
    const anchor = clipped.parentElement?.title && !clipped.title ? clipped.parentElement : clipped
    return { anchor, text: anchor.title || clipped.innerText }
  }
  if (control && icon) {
    const text = control.ariaLabel || control.title || control.querySelector(".sr-only")?.textContent
    if (text) return { anchor: control, text, icon }
  }
}

// Delegate across portals too. Native disabled buttons still receive pointer events,
// and lists only pay for overflow measurement on the actual hover target.
function SharedHints({ delay, closeDelay }: { delay: number; closeDelay: number }) {
  const [hint, setHint] = useState<Hint>()
  const id = useId()
  useEffect(() => {
    let timer: number
    let current: Hint | undefined
    let visible = false
    let title = ""
    const observer = new MutationObserver(() => {
      if (current && !current.anchor.isConnected) clear()
    })

    function clear() {
      clearTimeout(timer)
      observer.disconnect()
      if (current) {
        const { anchor } = current
        if (title && !anchor.hasAttribute("title")) anchor.title = title
        delete anchor.dataset.hoverIcon
        if (anchor.getAttribute("aria-describedby") === id) anchor.removeAttribute("aria-describedby")
      }
      current = undefined
      visible = false
      setHint(undefined)
    }

    function enter(event: PointerEvent | FocusEvent) {
      const target = event.target
      if (!(target instanceof Element)) return
      if ("pointerType" in event && event.pointerType === "touch") return
      // Touch browsers can send focus or compatibility mouse events after a tap.
      if (target.closest("header") && !window.matchMedia("(hover: hover)").matches) return
      const focus = event.type === "focusin"
      if (focus && !target.matches(":focus-visible")) return
      if (target.closest("[role=tooltip]")?.id === id) {
        clearTimeout(timer)
        return
      }
      if (current && !focus && current.anchor.contains(target)) {
        if (visible) clearTimeout(timer)
        return
      }
      const next = hintFor(target)
      if (!next) return
      if (current?.anchor === next.anchor && visible) {
        clearTimeout(timer)
        return
      }
      const warm = visible && current?.anchor.parentElement === next.anchor.parentElement
      clear()
      current = next
      const { anchor } = next
      title = anchor.title
      if (title) anchor.removeAttribute("title")
      if (next.icon) anchor.dataset.hoverIcon = ""
      function show() {
        if (!anchor.isConnected) return clear()
        visible = true
        observer.observe(document.body, { childList: true, subtree: true })
        if (!anchor.hasAttribute("aria-describedby")) anchor.setAttribute("aria-describedby", id)
        setHint(next)
      }
      if (focus || warm) show()
      else timer = window.setTimeout(show, delay)
    }

    function leave(event: FocusEvent | PointerEvent) {
      if (!current || !(event.target instanceof Element)) return
      if (!current.anchor.contains(event.target) && event.target.closest("[role=tooltip]")?.id !== id) return
      if (event.relatedTarget instanceof Node && current.anchor.contains(event.relatedTarget)) return
      if (!visible || event.type === "focusout" || current.anchor.hasAttribute("data-icon-hint")) return clear()
      clearTimeout(timer)
      timer = window.setTimeout(clear, closeDelay)
    }

    const events = new AbortController()
    const options = { capture: true, signal: events.signal }
    document.addEventListener("pointerover", enter, options)
    document.addEventListener("pointerout", leave, options)
    document.addEventListener("focusin", enter, options)
    document.addEventListener("focusout", leave, options)
    document.addEventListener("pointerdown", clear, options)
    document.addEventListener("keydown", e => { if (e.key === "Escape") clear() }, options)
    window.addEventListener("blur", clear, { signal: events.signal })
    return () => {
      events.abort()
      clear()
    }
  }, [delay, closeDelay, id])

  return hint && (
    <Tooltip open>
      <TooltipContent id={id} anchor={hint.anchor}>{hint.text}</TooltipContent>
    </Tooltip>
  )
}
