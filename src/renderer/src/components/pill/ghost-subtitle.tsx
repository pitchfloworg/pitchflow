import type { JSX } from 'react'

export interface GhostSubtitleProps {
  visible: boolean
  text: string
}

export function GhostSubtitle({ visible, text }: GhostSubtitleProps): JSX.Element | null {
  const trimmed = text.trim()
  if (!visible || trimmed.length === 0) {
    return null
  }

  return (
    <div
      data-pill-ghost="true"
      className="pointer-events-none flex h-[26px] min-w-[80px] max-w-[340px] items-center rounded-[9px] border border-white/10 bg-[#121110]/92 px-2.5 shadow-[0_8px_22px_rgba(0,0,0,0.34)] backdrop-blur-md transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
    >
      <div className="pf-ghost-mask flex min-w-0 flex-1 items-center justify-end overflow-hidden whitespace-nowrap text-[12px] font-medium leading-none tracking-[-0.01em] text-[#F5F3EE]">
        <span className="pl-2.5">{trimmed}</span>
      </div>
      <span
        aria-hidden="true"
        className="pf-caret-blink ml-1 inline-block h-[12px] w-[2px] shrink-0 rounded-full bg-[#FF5626]"
      />
    </div>
  )
}
