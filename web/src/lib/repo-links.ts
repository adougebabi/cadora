// Links from message text to the project's repository (T-105).

/** Web address of a repository given as `github.com/a/b`, `https://…`, or `git@host:a/b.git`; undefined when unknown. */
export function repoWebUrl(repo?: string): string | undefined {
  if (!repo) return
  let s = repo.trim().replace(/\.git$/, '').replace(/\/+$/, '')
  const ssh = /^(?:ssh:\/\/)?git@([^:/]+)[:/](.+)$/.exec(s)
  if (ssh) s = `${ssh[1]}/${ssh[2]}`
  s = s.replace(/^(?:https?:\/\/)?/, '')
  if (!/^[\w.-]+\.[a-z]{2,}(?::\d+)?\/[^\s]+\/[^\s]+$/i.test(s)) return
  return `https://${s}`
}

export function commitHref(repo: string | undefined, sha: string) {
  const base = repoWebUrl(repo)
  if (!base) return
  return /gitlab/i.test(base) ? `${base}/-/commit/${sha}` : `${base}/commit/${sha}`
}

export function pullHref(repo: string | undefined, n: string) {
  const base = repoWebUrl(repo)
  if (!base) return
  return /gitlab/i.test(base) ? `${base}/-/merge_requests/${n}` : `${base}/pull/${n}`
}

/** Quick test used before splitting a text node, so plain sentences skip the regex work. */
export const MAY_REFERENCE = /@|KP-\d|T-\d|#\d|PR ?\d|[0-9a-f]{7}/
