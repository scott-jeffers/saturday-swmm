/** Where a popover menu goes next to the button that opens it, so it is fully on screen. */

export type Rect = { left: number; top: number; right: number; bottom: number }

/**
 * Below the button when it fits, otherwise above, otherwise beside it (right, then left),
 * slid up or down to stay on screen. If nothing fits whole, it goes where there's most room
 * and `maxHeight` says how tall it may be (the menu scrolls inside).
 */
export function placePopover(
  anchor: Rect,
  w: number,
  h: number,
  vw: number,
  vh: number,
  opts: { gap?: number; margin?: number; align?: 'start' | 'end' } = {},
): { x: number; y: number; maxHeight?: number; side: 'below' | 'above' | 'right' | 'left' } {
  const gap = opts.gap ?? 4
  const m = opts.margin ?? 8
  const clampX = (x: number) => Math.min(Math.max(m, x), Math.max(m, vw - w - m))
  const clampY = (y: number) => Math.min(Math.max(m, y), Math.max(m, vh - h - m))
  const alignedX = clampX(opts.align === 'end' ? anchor.right - w : anchor.left)
  const below = vh - m - (anchor.bottom + gap)
  const above = anchor.top - gap - m
  if (h <= below) return { x: alignedX, y: anchor.bottom + gap, side: 'below' }
  if (h <= above) return { x: alignedX, y: anchor.top - gap - h, side: 'above' }
  const fitsTall = h <= vh - 2 * m
  if (fitsTall && anchor.right + gap + w + m <= vw) return { x: anchor.right + gap, y: clampY(anchor.top), side: 'right' }
  if (fitsTall && anchor.left - gap - w >= m) return { x: anchor.left - gap - w, y: clampY(anchor.top), side: 'left' }
  if (fitsTall) return { x: alignedX, y: clampY(anchor.top), side: below >= above ? 'below' : 'above' }
  return below >= above
    ? { x: alignedX, y: anchor.bottom + gap, maxHeight: Math.max(below, 0), side: 'below' }
    : { x: alignedX, y: m, maxHeight: Math.max(above, 0), side: 'above' }
}
