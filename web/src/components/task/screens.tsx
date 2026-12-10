import { cn } from '@/lib/utils'

/**
 * A stand-in for real screenshots in the demo: a small phone frame drawn with theme colours.
 * proto = design prototype, impl = implementation, fail = implementation with the avatar covering the button.
 */
export function ScreenshotThumb({ variant, className }: { variant: 'proto' | 'impl' | 'fail'; className?: string }) {
  const accent = variant === 'proto' ? 'var(--role-design)' : 'var(--primary)'
  return (
    <svg viewBox="0 0 60 110" role="img" aria-label={variant} className={cn('rounded-md border bg-background', className)}>
      <rect x="0" y="0" width="60" height="12" fill="var(--muted)" />
      <rect x="6" y="4" width="22" height="4" rx="2" fill="var(--muted-foreground)" opacity="0.5" />
      {variant === 'fail' ? (
        <circle cx="30" cy="40" r="17" fill={accent} opacity="0.85" />
      ) : (
        <circle cx="30" cy="32" r="10" fill={accent} opacity="0.85" />
      )}
      <rect x="14" y="50" width="32" height="4" rx="2" fill="var(--muted-foreground)" opacity="0.4" />
      <rect x="18" y="58" width="24" height="3" rx="1.5" fill="var(--muted-foreground)" opacity="0.25" />
      <rect x="10" y={variant === 'fail' ? 52 : 74} width="40" height="11" rx="5.5" fill={accent} opacity={variant === 'fail' ? 0.35 : 1} />
      {variant === 'fail' && <rect x="8" y="22" width="44" height="44" rx="4" fill="none" stroke="var(--destructive)" strokeWidth="1.5" strokeDasharray="3 2" />}
      <rect x="6" y="90" width="48" height="3" rx="1.5" fill="var(--muted-foreground)" opacity="0.2" />
      <rect x="6" y="97" width="36" height="3" rx="1.5" fill="var(--muted-foreground)" opacity="0.2" />
    </svg>
  )
}
