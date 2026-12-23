import type { ProjectCheck } from '@/lib/types'

// Injection for the .cadora skeleton step of the access check (T-743 C3): ?skeleton=<scenario id>, in the page
// query or in the hash route's query. Without it the mock checks stay as they are.
//   target-readonly  the target branch (dev in the mock) refuses the skeleton push (branch protection); task branches still push
//   remote-conflict  the target branch moved between the fetch and the push (non-fast-forward)
// The details are what internal/space/skeleton.go writes for these refusals.
export const skeletonScenarios = {
  'target-readonly': '没有直接推送到 dev 的权限（可能是分支保护），没创建 .cadora 骨架；可以手动在仓库里建 .cadora/direction.md\n ! [remote rejected] 3f2a91c -> dev (protected branch hook declined)\nerror: failed to push some refs to \'github.com:demo/cadora.git\'',
  'remote-conflict': 'dev 分支刚有新提交（git 冲突），没写入 .cadora 骨架，下次检查会再试\n ! [rejected]        3f2a91c -> dev (fetch first)\nerror: failed to push some refs to \'github.com:demo/cadora.git\'',
} as const

export type SkeletonScenario = keyof typeof skeletonScenarios

export function skeletonScenario(loc: Pick<Location, 'search' | 'hash'> | undefined = globalThis.location): SkeletonScenario | null {
  if (!loc) return null
  const value = new URLSearchParams(loc.hash.split('?')[1] ?? '').get('skeleton') ?? new URLSearchParams(loc.search).get('skeleton')
  return value && value in skeletonScenarios ? value as SkeletonScenario : null
}

/** With a scenario injected, every hard check passes and only the advisory skeleton item reports the refusal. */
export function injectSkeletonFailure(checks: ProjectCheck[], scenario: SkeletonScenario | null): ProjectCheck[] {
  if (!scenario) return checks
  return checks.map(c => ({
    ...c,
    items: [
      ...c.items.filter(i => i.key !== 'skeleton').map(i => ({ key: i.key, ok: true })),
      { key: 'skeleton' as const, ok: false, advisory: true, detail: skeletonScenarios[scenario] },
    ],
  }))
}
