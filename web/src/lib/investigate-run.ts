import type { Run } from './types'

const REPORT_ERROR_RE =
  /^(?:错误[：:]\s*)?(没有写出 report\.json|没有交回 report\.json|report\.json 读不到(?:（[^）]*）)?|report\.json 不是合法的 JSON(?:（[^）]*）)?|report\.json 里没有 conclusion|report\.json 太大)\s*[：:]\s*([\s\S]+)$/

const BOT_OUTPUT_RE = /^调查 bot 最后的输出[：:]\s*([\s\S]*)$/

export interface FailedInvestigationSplit {
  reason: string
  conclusion: string
  logLines: string[]
}

function splitSummary(summary: string): { reason: string; conclusion: string } {
  const trimmed = summary.trim()
  if (!trimmed) return { reason: '', conclusion: '' }

  const reportMatch = REPORT_ERROR_RE.exec(trimmed)
  if (reportMatch) {
    return {
      reason: reportMatch[1].trim(),
      conclusion: reportMatch[2].trim(),
    }
  }

  const nl = trimmed.indexOf('\n')
  if (nl !== -1) {
    const first = trimmed.slice(0, nl).trim()
    const rest = trimmed.slice(nl + 1).trim()
    if (rest && first.length <= 80 && (first.includes('report.json') || /^(?:错误|失败)[：:]/.test(first))) {
      return {
        reason: first.replace(/^错误[：:]\s*/, '').replace(/[：:]$/, '').trim(),
        conclusion: rest,
      }
    }
  }

  return { reason: trimmed, conclusion: '' }
}

function splitLogLines(lines: string[]): { reason: string; conclusion: string; cleanedLines: string[] } {
  const cleanedLines: string[] = []
  let reason = ''
  const conclusionParts: string[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const botMatch = BOT_OUTPUT_RE.exec(line.trim())
    if (botMatch) {
      const rest = [botMatch[1], ...lines.slice(i + 1)].join('\n').trim()
      if (rest) conclusionParts.push(rest)
      break
    }

    const reportMatch = REPORT_ERROR_RE.exec(line)
    if (reportMatch) {
      const shortErr = reportMatch[1].trim()
      reason = reason || shortErr
      cleanedLines.push(`错误：${shortErr}`)
      const rest = [reportMatch[2], ...lines.slice(i + 1)].join('\n').trim()
      if (rest) conclusionParts.push(rest)
      break
    }

    cleanedLines.push(line)
  }

  return {
    reason,
    conclusion: conclusionParts.join('\n\n').trim(),
    cleanedLines,
  }
}

/**
 * Separates a failed investigation run's conclusion from its short error reason.
 * Returns null for non-investigate runs, non-failed runs, or plain failures without a conclusion.
 */
export function parseFailedInvestigationRun(
  run: Pick<Run, 'kind' | 'state' | 'summary'>,
  logLines?: string[],
): FailedInvestigationSplit | null {
  if (run.kind !== 'investigate' || run.state !== 'failed') return null

  const fromSummary = splitSummary(run.summary ?? '')
  const fromLog = logLines ? splitLogLines(logLines) : { reason: '', conclusion: '', cleanedLines: [] }
  const conclusion = fromSummary.conclusion || fromLog.conclusion
  if (!conclusion) return null

  const reason = (fromSummary.reason || fromLog.reason || '未写出报告').replace(/^错误[：:]\s*/, '')
  return {
    reason,
    conclusion,
    logLines: logLines ? fromLog.cleanedLines : [],
  }
}
