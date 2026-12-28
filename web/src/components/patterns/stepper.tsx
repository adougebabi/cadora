import { Minus, Plus } from 'lucide-react'

/** Cadora Iris 步进器 (G 14): label on the start, − value + as separate square buttons on the end. */
export function Stepper({ label, value, onChange, min = 1, max }: { label: string; value: number; onChange: (v: number) => void; min?: number; max: number }) {
  return (
    <div className="iris-stepper" role="group" aria-label={label}>
      <span className="iris-stepper-label">{label}</span>
      <button type="button" aria-label={`减少${label}`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}><Minus aria-hidden /></button>
      <output aria-live="polite">{value}</output>
      <button type="button" aria-label={`增加${label}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}><Plus aria-hidden /></button>
    </div>
  )
}
