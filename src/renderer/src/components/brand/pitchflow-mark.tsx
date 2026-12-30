import { cn } from '@/libs/cn'

export interface PitchFlowMarkProps {
  size?: number
  className?: string
  animated?: boolean
  monochrome?: boolean
}

export function PitchFlowMark({
  size = 24,
  className,
  animated = false,
  monochrome = false
}: PitchFlowMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={cn('shrink-0', className)}
    >
      <rect
        x="2"
        y="9.6"
        width="2.6"
        height="4.8"
        rx="1.3"
        fill="currentColor"
        fillOpacity={monochrome ? 0.72 : 0.42}
      />
      <rect
        x="6.35"
        y="5.8"
        width="2.6"
        height="12.4"
        rx="1.3"
        fill="currentColor"
        fillOpacity={monochrome ? 0.88 : 0.76}
      />
      <rect
        x="10.7"
        y="2"
        width="2.6"
        height="20"
        rx="1.3"
        fill={monochrome ? 'currentColor' : 'var(--brand)'}
        className={cn(animated && 'animate-pulse')}
      />
      <rect
        x="15.05"
        y="6.6"
        width="2.6"
        height="10.8"
        rx="1.3"
        fill="currentColor"
        fillOpacity={monochrome ? 0.88 : 0.76}
      />
      <rect
        x="19.4"
        y="10"
        width="2.6"
        height="4"
        rx="1.3"
        fill="currentColor"
        fillOpacity={monochrome ? 0.72 : 0.42}
      />
    </svg>
  )
}
