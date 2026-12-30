import { describe, expect, it } from 'vitest'
import {
  PILL_DEFAULT_BOTTOM_MARGIN,
  PILL_DEFAULT_CARET_GAP,
  PILL_EDGE_MARGIN,
  PILL_WINDOW_HEIGHT,
  PILL_WINDOW_WIDTH,
  computePillPosition
} from '../../src/main/utils/pill-geometry'
import type { Rect } from '@shared/types/native'

const PRIMARY_WORK_AREA: Rect = {
  x: 0,
  y: 25,
  width: 1440,
  height: 875
}

describe('computePillPosition', () => {
  it('centers horizontally and docks above bottom edge in bottom-center mode', () => {
    const pos = computePillPosition({
      mode: 'bottom-center',
      caret: { x: 200, y: 200, width: 2, height: 18 },
      caretSource: 'range',
      workArea: PRIMARY_WORK_AREA
    })

    expect(pos.placedNearCaret).toBe(false)
    expect(pos.x).toBe(Math.round((1440 - PILL_WINDOW_WIDTH) / 2))
    expect(pos.y).toBe(25 + 875 - PILL_WINDOW_HEIGHT - PILL_DEFAULT_BOTTOM_MARGIN)
  })

  it('respects custom bottomMargin in bottom-center mode', () => {
    const pos = computePillPosition({
      mode: 'bottom-center',
      caret: null,
      workArea: PRIMARY_WORK_AREA,
      bottomMargin: 32
    })

    expect(pos.placedNearCaret).toBe(false)
    expect(pos.y).toBe(25 + 875 - PILL_WINDOW_HEIGHT - 32)
  })

  it('places pill horizontally centered on caret.x and cleanly below caret when space allows', () => {
    const caret: Rect = { x: 640, y: 300, width: 2, height: 20 }
    const pos = computePillPosition({
      mode: 'caret',
      caret,
      caretSource: 'range',
      workArea: PRIMARY_WORK_AREA
    })

    expect(pos.placedNearCaret).toBe(true)
    expect(pos.x).toBe(Math.round(caret.x - PILL_WINDOW_WIDTH / 2))
    expect(pos.y).toBe(caret.y + caret.height + PILL_DEFAULT_CARET_GAP)
  })

  it('accepts zero-width carets inside workArea bounds', () => {
    const caret: Rect = { x: 500, y: 400, width: 0, height: 16 }
    const pos = computePillPosition({
      mode: 'caret',
      caret,
      caretSource: 'marker',
      workArea: PRIMARY_WORK_AREA
    })

    expect(pos.placedNearCaret).toBe(true)
    expect(pos.x).toBe(500 - PILL_WINDOW_WIDTH / 2)
    expect(pos.y).toBe(400 + 16 + PILL_DEFAULT_CARET_GAP)
  })

  it('flips above caret when placing below would clip bottom edge of workArea', () => {
    const caret: Rect = { x: 700, y: 820, width: 2, height: 20 }
    const pos = computePillPosition({
      mode: 'caret',
      caret,
      caretSource: 'range',
      workArea: PRIMARY_WORK_AREA,
      caretGap: 10
    })

    expect(pos.placedNearCaret).toBe(true)
    expect(pos.y).toBe(caret.y - 10 - PILL_WINDOW_HEIGHT)
    expect(pos.y + PILL_WINDOW_HEIGHT).toBeLessThanOrEqual(caret.y - 10)
    expect(pos.y).toBeGreaterThanOrEqual(PRIMARY_WORK_AREA.y + PILL_EDGE_MARGIN)
  })

  it('clamps strictly inside left and right screen edges with 12px horizontal margin', () => {
    const leftCaret: Rect = { x: 20, y: 300, width: 2, height: 18 }
    const leftPos = computePillPosition({
      mode: 'caret',
      caret: leftCaret,
      caretSource: 'range',
      workArea: PRIMARY_WORK_AREA
    })
    expect(leftPos.placedNearCaret).toBe(true)
    expect(leftPos.x).toBe(PRIMARY_WORK_AREA.x + PILL_EDGE_MARGIN)

    const rightCaret: Rect = { x: 1430, y: 300, width: 2, height: 18 }
    const rightPos = computePillPosition({
      mode: 'caret',
      caret: rightCaret,
      caretSource: 'range',
      workArea: PRIMARY_WORK_AREA
    })
    expect(rightPos.placedNearCaret).toBe(true)
    expect(rightPos.x).toBe(
      PRIMARY_WORK_AREA.x + PRIMARY_WORK_AREA.width - PILL_WINDOW_WIDTH - PILL_EDGE_MARGIN
    )
  })

  it('clamps strictly inside top and bottom margins even on very compact workAreas', () => {
    const compactArea: Rect = { x: 0, y: 0, width: 600, height: 160 }
    const caretNearBottom: Rect = { x: 300, y: 90, width: 2, height: 18 }

    const pos = computePillPosition({
      mode: 'caret',
      caret: caretNearBottom,
      caretSource: 'range',
      workArea: compactArea
    })

    expect(pos.placedNearCaret).toBe(true)
    expect(pos.y).toBeGreaterThanOrEqual(compactArea.y + PILL_EDGE_MARGIN)
    expect(pos.y + PILL_WINDOW_HEIGHT).toBeLessThanOrEqual(
      compactArea.y + compactArea.height - PILL_EDGE_MARGIN
    )
  })

  it('handles multi-monitor negative coordinate workAreas cleanly', () => {
    const leftMonitor: Rect = { x: -1440, y: -120, width: 1440, height: 900 }

    const docked = computePillPosition({
      mode: 'bottom-center',
      caret: null,
      workArea: leftMonitor
    })
    expect(docked.placedNearCaret).toBe(false)
    expect(docked.x).toBe(Math.round(-1440 + (1440 - PILL_WINDOW_WIDTH) / 2))
    expect(docked.y).toBe(-120 + 900 - PILL_WINDOW_HEIGHT - PILL_DEFAULT_BOTTOM_MARGIN)

    const nearLeftEdge = computePillPosition({
      mode: 'caret',
      caret: { x: -1425, y: 200, width: 2, height: 18 },
      caretSource: 'range',
      workArea: leftMonitor
    })
    expect(nearLeftEdge.placedNearCaret).toBe(true)
    expect(nearLeftEdge.x).toBe(-1440 + PILL_EDGE_MARGIN)

    const nearRightEdge = computePillPosition({
      mode: 'caret',
      caret: { x: -10, y: 740, width: 2, height: 18 },
      caretSource: 'range',
      workArea: leftMonitor
    })
    expect(nearRightEdge.placedNearCaret).toBe(true)
    expect(nearRightEdge.x).toBe(-PILL_WINDOW_WIDTH - PILL_EDGE_MARGIN)
    expect(nearRightEdge.y).toBe(740 - PILL_DEFAULT_CARET_GAP - PILL_WINDOW_HEIGHT)
  })

  it('falls back to bottom-center when caret is null, unreliable, or outside workArea', () => {
    const nullCaret = computePillPosition({
      mode: 'caret',
      caret: null,
      workArea: PRIMARY_WORK_AREA
    })
    expect(nullCaret.placedNearCaret).toBe(false)
    expect(nullCaret.x).toBe(Math.round((1440 - PILL_WINDOW_WIDTH) / 2))

    const noneSource = computePillPosition({
      mode: 'caret',
      caret: { x: 500, y: 400, width: 2, height: 18 },
      caretSource: 'none',
      workArea: PRIMARY_WORK_AREA
    })
    expect(noneSource.placedNearCaret).toBe(false)

    const outOfBounds = computePillPosition({
      mode: 'caret',
      caret: { x: 2500, y: 400, width: 2, height: 18 },
      caretSource: 'range',
      workArea: PRIMARY_WORK_AREA
    })
    expect(outOfBounds.placedNearCaret).toBe(false)

    const negativeDims = computePillPosition({
      mode: 'caret',
      caret: { x: 500, y: 400, width: -10, height: 18 },
      caretSource: 'range',
      workArea: PRIMARY_WORK_AREA
    })
    expect(negativeDims.placedNearCaret).toBe(false)
  })
})
