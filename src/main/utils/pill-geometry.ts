import type { PasteContext, Rect } from '@shared/types/native'

export const PILL_WINDOW_WIDTH = 388
export const PILL_WINDOW_HEIGHT = 112
export const PILL_EDGE_MARGIN = 12
export const PILL_DEFAULT_BOTTOM_MARGIN = 18
export const PILL_DEFAULT_CARET_GAP = 8

export interface PillPositionInput {
  mode: 'caret' | 'bottom-center'
  caret: Rect | null
  caretSource?: PasteContext['caretSource']
  workArea: Rect
  bottomMargin?: number
  caretGap?: number
}

export interface PillPositionResult {
  x: number
  y: number
  placedNearCaret: boolean
}

function clamp(value: number, min: number, max: number): number {
  if (min > max) {
    return Math.round((min + max) / 2)
  }
  return Math.min(Math.max(value, min), max)
}

function isFiniteRect(rect: Rect): boolean {
  return (
    Number.isFinite(rect.x) &&
    Number.isFinite(rect.y) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height)
  )
}

function isValidCaretInWorkArea(
  caret: Rect | null,
  caretSource: PasteContext['caretSource'] | undefined,
  workArea: Rect
): caret is Rect {
  if (!caret || caretSource === 'none') {
    return false
  }
  if (!isFiniteRect(caret) || caret.width < 0 || caret.height < 0) {
    return false
  }

  const areaRight = workArea.x + workArea.width
  const areaBottom = workArea.y + workArea.height

  return (
    caret.x >= workArea.x &&
    caret.x <= areaRight &&
    caret.y >= workArea.y &&
    caret.y <= areaBottom
  )
}

export function computePillPosition(input: PillPositionInput): PillPositionResult {
  const {
    mode,
    caret,
    caretSource,
    workArea,
    bottomMargin = PILL_DEFAULT_BOTTOM_MARGIN,
    caretGap = PILL_DEFAULT_CARET_GAP
  } = input

  if (mode === 'caret' && isValidCaretInWorkArea(caret, caretSource, workArea)) {
    const minX = workArea.x + PILL_EDGE_MARGIN
    const maxX = workArea.x + workArea.width - PILL_WINDOW_WIDTH - PILL_EDGE_MARGIN
    const minY = workArea.y + PILL_EDGE_MARGIN
    const maxY = workArea.y + workArea.height - PILL_WINDOW_HEIGHT - PILL_EDGE_MARGIN

    const rawX = Math.round(caret.x - PILL_WINDOW_WIDTH / 2)
    const x = clamp(rawX, minX, maxX)

    // The pill body is anchored at the bottom of the 388x112 window so the
    // ghost subtitle chip floats cleanly above it without obscuring the caret line.
    const belowY = Math.round(caret.y + caret.height + caretGap)
    const aboveY = Math.round(caret.y - caretGap - PILL_WINDOW_HEIGHT)

    const fitsBelow = belowY + PILL_WINDOW_HEIGHT <= workArea.y + workArea.height - PILL_EDGE_MARGIN
    const rawY = fitsBelow ? belowY : aboveY
    const y = clamp(rawY, minY, maxY)

    return {
      x,
      y,
      placedNearCaret: true
    }
  }

  const centeredX = Math.round(workArea.x + (workArea.width - PILL_WINDOW_WIDTH) / 2)
  const dockedY = Math.round(workArea.y + workArea.height - PILL_WINDOW_HEIGHT - bottomMargin)

  return {
    x: centeredX,
    y: Math.max(workArea.y, dockedY),
    placedNearCaret: false
  }
}
