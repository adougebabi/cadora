import { Markdown } from '@/components/chat/markdown'
import { Text } from '@/components/patterns'
import type { Journey } from '@/lib/types'

/** The real use a feature must pass before it counts as done, and what the person has to provide for it. */
export function JourneyBlock({ journey, titled = true }: { journey?: Journey; titled?: boolean }) {
  if (!journey?.text?.trim()) return null
  const needs = journey.needs?.filter(need => need.trim()) ?? []
  return (
    <div data-journey="" className="grid min-w-0 gap-(--ui-space-8) [overflow-wrap:anywhere]">
      {titled && <Text kind="meta">做完后会这样走一遍，走通才算完成</Text>}
      <Markdown text={journey.text} />
      {needs.length > 0 && (
        <div className="grid gap-(--ui-space-4)">
          <Text kind="meta">需要先备好</Text>
          <ul className="list-disc ps-5">{needs.map(need => <li key={need}>{need}</li>)}</ul>
        </div>
      )}
    </div>
  )
}
