import './form-popup.css'

// Mobile keyboards can resize the visual viewport without resizing fixed-position elements.
export function fitFormPopup(popup: HTMLDivElement | null) {
  const viewport = window.visualViewport
  const body = popup?.querySelector<HTMLElement>('.form-popup-body')
  if (!popup || !viewport || !body) return

  const update = () => {
    // Let the browser handle pinch zoom without resizing the form around the zoomed area.
    if (viewport.scale !== 1) return
    popup.style.setProperty('--form-viewport-height', `${viewport.height}px`)
    popup.style.setProperty('--form-viewport-top', `${viewport.offsetTop}px`)
    popup.style.setProperty('--form-viewport-bottom', `${Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)}px`)

    const focused = document.activeElement
    if (focused instanceof HTMLElement && body.contains(focused)) {
      const field = focused.getBoundingClientRect()
      const visible = body.getBoundingClientRect()
      if (field.top < visible.top && field.bottom <= visible.bottom) {
        body.scrollTop += field.top - visible.top
      } else if (field.bottom > visible.bottom && field.top >= visible.top) {
        body.scrollTop += field.bottom - visible.bottom
      }
    }
  }
  update()
  viewport.addEventListener('resize', update)
  viewport.addEventListener('scroll', update)
  return () => {
    viewport.removeEventListener('resize', update)
    viewport.removeEventListener('scroll', update)
  }
}
