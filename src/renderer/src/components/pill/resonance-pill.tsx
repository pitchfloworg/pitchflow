import { useEffect, useRef, useState, type JSX } from 'react'
import type { PillStatePayload } from '@shared/types/dictation'
import { GhostSubtitle } from './ghost-subtitle'

export interface ResonancePillProps {
  state: PillStatePayload
  onInteractiveChange?: (interactive: boolean) => void
  onStartHandsFree?: () => void
  onConfirmHandsFree?: () => void
  onCancelHandsFree?: () => void
}

const DEFAULT_NINE_LEVELS = [0.22, 0.3, 0.44, 0.62, 0.78, 0.62, 0.44, 0.3, 0.22]
const BAR_FLOOR = 0.16
const BAR_CEIL = 1

function clampBarLevel(value: number): number {
  if (!Number.isFinite(value)) {
    return BAR_FLOOR
  }
  if (value < BAR_FLOOR) {
    return BAR_FLOOR
  }
  if (value > BAR_CEIL) {
    return BAR_CEIL
  }
  return value
}

function normalizeNineLevels(levels?: number[]): number[] {
  if (!levels || levels.length === 0) {
    return DEFAULT_NINE_LEVELS
  }
  if (levels.length === 9) {
    return levels.map(clampBarLevel)
  }
  const result: number[] = []
  for (let i = 0; i < 9; i++) {
    const srcIdx = Math.min(levels.length - 1, Math.floor((i * levels.length) / 9))
    result.push(clampBarLevel(levels[srcIdx] ?? BAR_FLOOR))
  }
  return result
}

function formatElapsed(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds))
  const minutes = Math.floor(safeSeconds / 60)
  const seconds = safeSeconds % 60
  return `${minutes}:${seconds.toString().padStart(2, '0')}`
}

function formatLanguageTag(language: string): string {
  const primary = (language || 'en').trim().split('-')[0] || 'en'
  return primary.toUpperCase()
}

function useElapsedSeconds(active: boolean, startedAt?: number): number {
  const [elapsed, setElapsed] = useState(0)

  useEffect(() => {
    if (!active) {
      setElapsed(0)
      return
    }

    const origin = typeof startedAt === 'number' && startedAt > 0 ? startedAt : Date.now()
    const update = (): void => {
      setElapsed(Math.max(0, Math.floor((Date.now() - origin) / 1000)))
    }

    update()
    const timer = window.setInterval(update, 250)
    return () => {
      window.clearInterval(timer)
    }
  }, [active, startedAt])

  return elapsed
}

function CancelIcon(): JSX.Element {
  return (
    <svg
      width="10"
      height="10"
      viewBox="0 0 10 10"
      fill="none"
      aria-hidden="true"
      className="block"
    >
      <path
        d="M2.25 2.25L7.75 7.75M7.75 2.25L2.25 7.75"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  )
}

function ConfirmCheckIcon(): JSX.Element {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 12 12"
      fill="none"
      aria-hidden="true"
      className="block"
    >
      <path
        d="M2.25 6.35L4.85 8.95L9.75 3.4"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function AnimatedInjectedCheckIcon(): JSX.Element {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 14 14"
      fill="none"
      aria-hidden="true"
      className="block shrink-0 text-[#FF5626]"
    >
      <path
        d="M2.75 7.45L5.7 10.4L11.25 4.1"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="pf-check-draw"
      />
    </svg>
  )
}

function UndoIcon(): JSX.Element {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 14 14"
      fill="none"
      aria-hidden="true"
      className="block shrink-0 text-[#F59E0B]"
    >
      <path
        d="M5.25 3.25L2.5 5.75L5.25 8.25"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M3 5.75H8.5C10.1569 5.75 11.5 7.09315 11.5 8.75C11.5 10.4069 10.1569 11.75 8.5 11.75H6"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
      />
    </svg>
  )
}

function ClipboardIcon(): JSX.Element {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 14 14"
      fill="none"
      aria-hidden="true"
      className="block shrink-0 text-[#F59E0B]"
    >
      <rect
        x="3.25"
        y="3"
        width="7.5"
        height="9"
        rx="1.5"
        stroke="currentColor"
        strokeWidth="1.35"
      />
      <path
        d="M5.25 3V2.5C5.25 1.94772 5.69772 1.5 6.25 1.5H7.75C8.30228 1.5 8.75 1.94772 8.75 2.5V3"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
    </svg>
  )
}

interface AcousticBarsProps {
  levels: number[]
  barHeightClass: string
}

function AcousticBars({ levels, barHeightClass }: AcousticBarsProps): JSX.Element {
  const count = levels.length
  const outerCount = count === 9 ? 2 : 1

  return (
    <div
      aria-hidden="true"
      className={`flex items-center justify-center gap-[3px] ${barHeightClass}`}
    >
      {levels.map((level, index) => {
        const isCenter = index >= outerCount && index < count - outerCount
        const background = isCenter
          ? 'linear-gradient(180deg, #FF8854 0%, #FF5626 100%)'
          : 'rgba(255, 136, 84, 0.5)'

        return (
          <span
            key={index}
            className={`block w-[2.5px] rounded-full origin-center will-change-transform ${barHeightClass}`}
            style={{
              background,
              transform: `scaleY(${level.toFixed(3)})`
            }}
          />
        )
      })}
    </div>
  )
}

const PILL_TRANSITION = 'transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]'

export function ResonancePill({
  state,
  onInteractiveChange,
  onStartHandsFree,
  onConfirmHandsFree,
  onCancelHandsFree
}: ResonancePillProps): JSX.Element {
  const isActiveAudio = state.status === 'listening' || state.status === 'handsfree'
  const supportsHoverInteraction =
    state.status === 'handsfree' || (state.status === 'idle' && state.idleMode !== 'hidden')
  const elapsedSeconds = useElapsedSeconds(isActiveAudio, state.startedAt)
  const interactiveRef = useRef(false)

  useEffect(() => {
    if (!supportsHoverInteraction && interactiveRef.current) {
      interactiveRef.current = false
      onInteractiveChange?.(false)
    }
  }, [supportsHoverInteraction, onInteractiveChange])

  useEffect(() => {
    return () => {
      if (interactiveRef.current) {
        interactiveRef.current = false
        onInteractiveChange?.(false)
      }
    }
  }, [onInteractiveChange])

  const handleInteractiveMouseEnter = (): void => {
    if (!interactiveRef.current) {
      interactiveRef.current = true
      onInteractiveChange?.(true)
    }
  }

  const handleInteractiveMouseLeave = (): void => {
    if (interactiveRef.current) {
      interactiveRef.current = false
      onInteractiveChange?.(false)
    }
  }

  const nineLevels = normalizeNineLevels(state.levels)
  const sevenLevels = nineLevels.slice(1, 8)
  const showGhost =
    state.showGhostSubtitles !== false &&
    isActiveAudio &&
    state.ghostText.trim().length > 0

  const renderPill = (): JSX.Element => {
    switch (state.status) {
      case 'idle': {
        if (state.idleMode === 'hidden') {
          return (
            <div
              data-pill-status="idle"
              data-idle-mode="hidden"
              aria-hidden="true"
              className={`pointer-events-none h-0 w-0 scale-90 opacity-0 ${PILL_TRANSITION}`}
            />
          )
        }

        return (
          <button
            type="button"
            data-pill-status="idle"
            data-idle-mode="slim-notch"
            aria-label="Start hands-free dictation"
            title="Click to start hands-free dictation"
            onMouseEnter={handleInteractiveMouseEnter}
            onMouseLeave={handleInteractiveMouseLeave}
            onClick={onStartHandsFree}
            className={`pointer-events-auto group flex h-[10px] w-[48px] cursor-pointer items-center justify-center rounded-full border border-white/12 bg-[#121110]/85 opacity-70 shadow-[0_6px_18px_rgba(0,0,0,0.34)] backdrop-blur-md hover:h-[14px] hover:w-[60px] hover:border-[rgba(255,86,38,0.4)] hover:opacity-100 active:scale-95 ${PILL_TRANSITION}`}
          >
            <span className="h-[4px] w-[4px] rounded-full bg-[#6E6961] transition-colors duration-200 group-hover:bg-[#FF5626]" />
          </button>
        )
      }

      case 'listening': {
        const showTimer = elapsedSeconds >= 3
        const rightTag = showTimer
          ? formatElapsed(elapsedSeconds)
          : state.codeSpeakActive
            ? '</>'
            : formatLanguageTag(state.language)

        const ledColorClass = state.whisperActive
          ? 'bg-[#F59E0B] shadow-[0_0_8px_rgba(245,158,11,0.72)]'
          : 'bg-[#FF5626] shadow-[0_0_8px_rgba(255,86,38,0.72)]'

        return (
          <div
            data-pill-status="listening"
            data-whisper-active={state.whisperActive ? 'true' : 'false'}
            className={`flex h-[32px] w-[118px] items-center justify-between rounded-full border border-[rgba(255,86,38,0.36)] bg-[#121110]/94 px-3 shadow-[0_12px_30px_rgba(0,0,0,0.42),0_0_0_1px_rgba(255,86,38,0.14)] backdrop-blur-xl ${PILL_TRANSITION}`}
          >
            <span
              aria-hidden="true"
              className={`pf-led-pulse h-[7px] w-[7px] shrink-0 rounded-full ${ledColorClass}`}
            />
            <AcousticBars levels={nineLevels} barHeightClass="h-[16px]" />
            <span
              className={`min-w-[24px] text-right font-mono text-[10px] font-medium leading-none tabular-nums tracking-[0.02em] ${
                !showTimer && state.codeSpeakActive ? 'text-[#FF8854]' : 'text-[#C8C3BA]'
              }`}
            >
              {rightTag}
            </span>
          </div>
        )
      }

      case 'handsfree': {
        return (
          <div
            data-pill-status="handsfree"
            data-whisper-active={state.whisperActive ? 'true' : 'false'}
            onMouseEnter={handleInteractiveMouseEnter}
            onMouseLeave={handleInteractiveMouseLeave}
            className={`pointer-events-auto flex h-[34px] w-[156px] items-center justify-between rounded-full border border-[rgba(255,86,38,0.45)] bg-[#121110]/95 px-1.5 shadow-[0_12px_30px_rgba(0,0,0,0.46),0_0_0_1px_rgba(255,86,38,0.18)] backdrop-blur-xl ${PILL_TRANSITION}`}
          >
            <button
              type="button"
              aria-label="Cancel hands-free dictation"
              onClick={onCancelHandsFree}
              className="flex h-[22px] w-[22px] shrink-0 cursor-pointer items-center justify-center rounded-full bg-white/10 text-[#F5F3EE] transition-colors duration-150 hover:bg-white/20 active:scale-95"
            >
              <CancelIcon />
            </button>
            <div className="flex items-center gap-2">
              <AcousticBars levels={sevenLevels} barHeightClass="h-[15px]" />
              <span className="font-mono text-[10px] font-medium leading-none tabular-nums text-[#F5F3EE]/85">
                {formatElapsed(elapsedSeconds)}
              </span>
            </div>
            <button
              type="button"
              aria-label="Confirm hands-free dictation"
              onClick={onConfirmHandsFree}
              className="flex h-[22px] w-[22px] shrink-0 cursor-pointer items-center justify-center rounded-full bg-[#FF5626] text-[#121110] transition-colors duration-150 hover:bg-[#ff6a3e] active:scale-95"
            >
              <ConfirmCheckIcon />
            </button>
          </div>
        )
      }

      case 'processing': {
        return (
          <div
            data-pill-status="processing"
            className={`flex h-[32px] w-[90px] items-center justify-between rounded-full border border-white/12 bg-[#121110]/94 px-3 shadow-[0_10px_28px_rgba(0,0,0,0.45)] backdrop-blur-xl ${PILL_TRANSITION}`}
          >
            <div className="relative h-[3px] w-[38px] overflow-hidden rounded-full bg-white/10">
              <div className="pf-comet-sweep absolute inset-y-0 left-0 w-[18px] rounded-full" />
            </div>
            <span className="font-mono text-[10px] font-medium leading-none tracking-[0.06em] text-[#9B968E]">
              ASR
            </span>
          </div>
        )
      }

      case 'injected': {
        const latencyLabel =
          state.showLatencyBadge !== false && typeof state.inferenceMs === 'number'
            ? `${Math.max(1, Math.round(state.inferenceMs))}ms`
            : 'Done'

        return (
          <div
            data-pill-status="injected"
            data-undone={state.undone ? 'true' : 'false'}
            className={`flex h-[32px] w-[102px] items-center justify-center gap-1.5 rounded-full border border-[rgba(255,86,38,0.34)] bg-[#121110]/94 px-3 shadow-[0_10px_28px_rgba(0,0,0,0.42),0_0_0_1px_rgba(255,86,38,0.12)] backdrop-blur-xl ${PILL_TRANSITION}`}
          >
            {state.undone ? (
              <>
                <UndoIcon />
                <span className="font-mono text-[11px] font-medium leading-none tracking-wide text-[#F5F3EE]">
                  Undone
                </span>
              </>
            ) : (
              <>
                <AnimatedInjectedCheckIcon />
                <span className="font-mono text-[11px] font-medium leading-none tabular-nums tracking-wide text-[#F5F3EE]">
                  {latencyLabel}
                </span>
              </>
            )}
          </div>
        )
      }

      case 'copied-fallback': {
        return (
          <div
            data-pill-status="copied-fallback"
            className={`flex h-[34px] w-[186px] items-center justify-center gap-1.5 rounded-full border border-[rgba(245,158,11,0.38)] bg-[#121110]/95 px-3 text-[11px] font-medium text-[#F5F3EE] shadow-[0_10px_28px_rgba(0,0,0,0.46)] backdrop-blur-xl ${PILL_TRANSITION}`}
          >
            <ClipboardIcon />
            <span className="whitespace-nowrap">Copied · ⌘V to paste</span>
          </div>
        )
      }

      case 'error': {
        return (
          <div
            data-pill-status="error"
            className={`flex h-[34px] w-[178px] items-center justify-center gap-2 rounded-full border border-[rgba(248,113,113,0.40)] bg-[#121110]/95 px-3 text-[11px] font-medium text-[#F5F3EE] shadow-[0_10px_28px_rgba(0,0,0,0.46)] backdrop-blur-xl ${PILL_TRANSITION}`}
          >
            <span
              aria-hidden="true"
              className="h-[7px] w-[7px] shrink-0 rounded-full bg-[#F87171] shadow-[0_0_8px_rgba(248,113,113,0.6)]"
            />
            <span className="truncate">{state.errorMessage || 'Dictation error'}</span>
          </div>
        )
      }
    }
  }

  return (
    <div className="pointer-events-none flex h-[112px] w-[388px] select-none flex-col items-center justify-end gap-[6px] pb-3 font-sans">
      <GhostSubtitle visible={showGhost} text={state.ghostText} />
      {renderPill()}
    </div>
  )
}
