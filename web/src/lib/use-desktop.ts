import { useEffect, useState } from 'react'

export function useIsDesktop(q = '(min-width: 1024px)') {
  const [desktop, setDesktop] = useState(() => typeof window === 'undefined' || window.matchMedia(q).matches)
  useEffect(() => {
    const m = window.matchMedia(q)
    const fn = () => setDesktop(m.matches)
    fn()
    m.addEventListener('change', fn)
    return () => m.removeEventListener('change', fn)
  }, [q])
  return desktop
}

/** The one phone / desktop boundary: the PC frame, page headers and overlays all switch here. */
export const FRAME_DESKTOP = '(min-width: 769px)'
export function useIsFrameDesktop() {
  return useIsDesktop(FRAME_DESKTOP)
}
