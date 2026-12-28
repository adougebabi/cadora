import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { Action } from '@/components/patterns'
import { useUi } from '@/store/ui'

export const verificationRecipePath = '.cadora/recipes/verify.yaml'

export function RecipeSetupLink({ projectId, path = verificationRecipePath }: { projectId: string; path?: string }) {
  const { t } = useTranslation()
  return (
    <Action variant="secondary" nativeButton={false} render={<Link to="/p/$pid/pm" params={{ pid: projectId }} />}
      onClick={() => {
        const ui = useUi.getState()
        const conversation = `pm:${projectId}`
        const request = t('settings.recipeSetupRequest', { path })
        const draft = ui.drafts[conversation]?.trimEnd()
        if (!draft?.includes(request)) ui.setDraft(conversation, draft ? `${draft}\n\n${request}` : request)
      }}>
      {t('settings.recipeSetupAction')}
    </Action>
  )
}
