import { engineLimitStatusLabel, summarizeLimitReason } from './engine-impact'
import { apiReady, type Bot, type EngineChoice, type Space } from './types'

export function spaceEngineOptions(space: Space | undefined, engines: EngineChoice[], bot: Pick<Bot, 'id' | 'role'>) {
  if (!space) return []
  const options = engines.flatMap(engine => {
    if (bot.role === 'pm' && !engine.instance) return []
    const reported = engine.spaces.find(report => report.id === space.id)
    const details = space.engines.find(item =>
      engine.instance ? item.instanceId === engine.key : !item.instanceId && item.name === engine.label)
    const state = details?.state ?? reported?.state
    if (!state) return []

    let reason = ''
    let limit = ''
    if (state === 'missing') reason = '此空间未检测到该引擎'
    else if (engine.instance && !engine.instance.enabled) reason = 'API 实例已停用'
    else if (engine.instance ? !engine.instance.ready : engine.key === 'api' && !apiReady(engine.api)) reason = 'API 实例尚未配置完整'
    else if (state === 'limited' && (!details?.limitBot || details.limitBot === bot.id)) {
      limit = details ? engineLimitStatusLabel(details) : '额度受限'
      reason = details ? summarizeLimitReason(details).replace(/。$/, '') : '此空间的引擎额度受限'
    }
    return [{ engine, engineLabel: engine.instance?.name ?? engine.label, reason, limit }]
  })
  if (bot.role === 'pm') return options

  // A space can report a missing CLI before that engine is configured in the catalog.
  for (const item of space.engines) {
    if (item.state !== 'missing' || item.instanceId || options.some(option => option.engine.label === item.name)) continue
    options.push({
      engine: { key: item.name, label: item.name, builtin: false, spaces: [] },
      engineLabel: item.name,
      reason: '此空间未检测到该引擎',
      limit: '',
    })
  }
  return options
}
