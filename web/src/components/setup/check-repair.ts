import type { CheckKey, ProjectCheck } from '@/lib/types'

/** The host of a git URL (github.com when it cannot tell). */
function repoHost(repo: string) {
  const m = repo.match(/^[a-z+]+:\/\/(?:[^@/]+@)?([^/:]+)/i) ?? repo.match(/^[^@\s]+@([^:]+):/)
  return m?.[1] ?? 'github.com'
}

const isSsh = (repo: string) => !/^https?:\/\//i.test(repo)

/** Commands that fix a failed check, run on the space's machine. */
export function fixCommands(key: CheckKey, repo: string, detail?: string) {
  const host = repoHost(repo)
  switch (key) {
    case 'read':
    case 'push':
      return isSsh(repo) ? `cat ~/.ssh/id_ed25519.pub || ssh-keygen -t ed25519\nssh -T git@${host}` : `gh auth login --hostname ${host}\ngh auth setup-git`
    case 'gh':
      return `gh auth login --hostname ${host}`
    case 'host':
      return detail?.match(/GOTMPDIR=\/[\w./-]+(?=\s|$)/)?.[0] ?? ''
    case 'pm':
      return 'mkdir -p ~/.local/bin && corepack enable --install-directory ~/.local/bin pnpm yarn'
    case 'browser':
      return 'sudo npx -y playwright@1.58.0 install-deps chromium\nnpx -y playwright@1.58.0 install chromium'
    default:
      return ''
  }
}

/** Failed items that block onboarding; an advisory item (the .cadora skeleton) only explains, it never blocks. */
export const failedChecks = (check: ProjectCheck) => check.pending ? [] : check.items.filter(item => !item.ok && !item.advisory)
