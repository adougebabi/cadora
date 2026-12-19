export { cn } from "cn"

export function hasByteCount(value?: number | null): value is number {
  return value != null && Number.isFinite(value) && value >= 0
}

/** formatBytes renders a byte count in human units (1024-based): 0 B, 512 KB, 1.4 GB. */
export function formatBytes(n: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let v = Math.max(0, n || 0)
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${i === 0 || v >= 10 ? Math.round(v) : v.toFixed(1)} ${units[i]}`
}

/** formatCost renders an API-price equivalent: ≈ $7.73; under a cent still shows as something, not $0.00. */
export function formatCost(usd: number): string {
  return usd > 0 && usd < 0.01 ? '< $0.01' : `≈ $${usd.toFixed(2)}`
}
