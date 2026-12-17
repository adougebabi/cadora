import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, Copy } from 'lucide-react'
import { Action } from './action'
import { Text } from './card'
import './section.css'

export function Section({ title, action, children, className }: {
  title: ReactNode
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section data-pattern-section="" className={className}>
      <div data-pattern-section-header="">
        <Text kind="title" render={<h2 />}>{title}</Text>
        {action}
      </div>
      {children}
    </section>
  )
}

export function CopyCommand({ command, label }: { command: string; label: string }) {
  const [copied, setCopied] = useState(false)
  const [copying, setCopying] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => clearTimeout(timer.current), [])

  async function copy() {
    setCopying(true)
    try {
      await navigator.clipboard.writeText(command)
      setCopied(true)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopied(false), 1800)
    } catch {
      // The command stays visible for manual copying.
      setCopied(false)
    } finally {
      setCopying(false)
    }
  }

  return (
    <div data-pattern-copy-command="">
      <pre>{command}</pre>
      <Action variant="secondary" iconOnly aria-label={label} busy={copying} onClick={copy}>
        {copied ? <Check /> : <Copy />}
      </Action>
    </div>
  )
}
