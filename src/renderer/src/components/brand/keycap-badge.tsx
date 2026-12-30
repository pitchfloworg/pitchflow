import { cn } from '@/libs/cn'

export interface KeycapBadgeProps {
  label: string
  active?: boolean
  size?: 'sm' | 'md' | 'lg'
  className?: string
}

const sizeClasses: Record<NonNullable<KeycapBadgeProps['size']>, string> = {
  sm: 'h-5 min-w-5 px-1.5 text-[10px]',
  md: 'h-6 min-w-6 px-2 text-[11px]',
  lg: 'h-9 min-w-9 px-3 text-[13px]'
}

export function KeycapBadge({
  label,
  active = false,
  size = 'md',
  className
}: KeycapBadgeProps) {
  return (
    <kbd
      className={cn(
        'inline-flex items-center justify-center rounded-[7px] border font-mono font-medium leading-none tracking-tight select-none transition-all duration-150',
        active
          ? 'translate-y-[1px] border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)] shadow-[0_0_0_1px_var(--brand)]'
          : 'border-border bg-card text-foreground shadow-[0_1.5px_0_0_var(--border)]',
        sizeClasses[size],
        className
      )}
    >
      {label}
    </kbd>
  )
}
