/** 视觉可小、热区透明扩展：桌面 ≥ --ui-control-h-compact，触屏 ≥ --ui-control-h-touch（宽高同）。 */
export const hitArea =
  "relative after:absolute after:left-1/2 after:top-1/2 after:-translate-x-1/2 after:-translate-y-1/2 after:content-[''] " +
  "after:min-h-[var(--ui-control-h-compact)] after:min-w-[var(--ui-control-h-compact)] after:h-full after:w-full " +
  "[@media(pointer:coarse)]:after:min-h-[var(--ui-control-h-touch)] [@media(pointer:coarse)]:after:min-w-[var(--ui-control-h-touch)] " +
  "max-md:after:min-h-[var(--ui-control-h-touch)] max-md:after:min-w-[var(--ui-control-h-touch)]"

/** ≥2px :focus-visible 焦点环。 */
export const focusRing =
  "outline-none focus-visible:outline-[length:var(--ui-focus-width)] focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-focus)]"
