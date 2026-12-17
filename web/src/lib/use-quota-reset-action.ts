import { toast } from 'sonner'
import { useResetQuota } from './queries'

export type ResetTarget = { instanceId?: string; spaceId: string; name: string; localPause?: boolean }

export function useQuotaResetAction(target?: ResetTarget) {
  const action = useResetQuota()
  const submit = async () => {
    if (!target || action.isPending) return
    const { spaceId, name, localPause, instanceId } = target
    try {
      await action.mutateAsync({ id: spaceId, engine: instanceId ?? name })
      toast.success(localPause ? '已解除本地暂停，任务会重新排队' : '已取消额度限制')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '未能解除限制')
    }
  }
  return { busy: action.isPending, onClick: submit, children: target?.localPause ? '解除本地暂停' : '解除额度限制' }
}
