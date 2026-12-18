import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { AvatarLook, Bot, BotStatus } from '@/lib/types'

export type AvatarMood = BotStatus | 'thinking' | 'done' | 'quota'
export const moods: Record<AvatarMood, string> = {
  idle: '空闲',
  working: '工作中',
  thinking: '思考',
  waiting: '等待决策',
  stuck: '受阻 / 出错',
  quota: '额度受限',
  done: '完成',
  offline: '休眠 / 离线',
}
/** Which eye drawing each mood uses; the rest keep the open bean eyes. */
export const eyeShape: Partial<Record<AvatarMood, string>> = {
  stuck: 'cross',
  quota: 'tired',
  done: 'smile',
  offline: 'closed',
}
export function memberAvatarMood(bot: Bot, completed?: boolean, quotaLimited?: boolean): AvatarMood {
  // A finished assignment must never mask a new run, a restriction or offline status.
  return completed && bot.status === 'idle' && !bot.currentTaskId
    ? 'done'
    : bot.role === 'pm' && bot.status === 'working'
      ? 'thinking'
      : bot.status === 'stuck' && quotaLimited
        ? 'quota'
        : bot.status
}

export const hairNames = ['齐肩直发','碎短发','双丸子','微卷发']
export const items = ['迷你皇冠','头戴耳机','盾牌发夹','贝雷帽','扳手发夹','半框眼镜','护目镜','无配饰']
// Columns: name, background circle, hair, outline, hair shine, hair at ≤20px (more saturated so it reads as a colour block).
export const palette = [
  ['PM 紫','var(--bg-avatar-pm, #f3eff7)','var(--hair-pm, #583b73)','var(--avatar-stroke, #2d2638)','#846889','var(--hair-pm, #583b73)'],
  ['开发蓝','var(--bg-avatar-dev, #ebf2fa)','var(--hair-dev, #283e6b)','var(--avatar-stroke, #2d2638)','#7589bc','var(--hair-dev, #283e6b)'],
  ['验收绿','var(--bg-avatar-qa, #ebf5f0)','var(--hair-qa, #2a5243)','var(--avatar-stroke, #2d2638)','#79a58a','var(--hair-qa, #2a5243)'],
  ['设计粉','var(--bg-avatar-design, #faf0f4)','var(--hair-design, #853957)','var(--avatar-stroke, #2d2638)','#df819e','var(--hair-design, #853957)'],
  ['运维棕','var(--bg-avatar-ops, #faf3eb)','var(--hair-ops, #6b4732)','var(--avatar-stroke, #2d2638)','#ce956c','var(--hair-ops, #6b4732)'],
  ['云端银蓝','var(--bg-avatar-cloud, #eff4f7)','var(--hair-cloud, #4a6583)','var(--avatar-stroke, #2d2638)','#9eb3c7','var(--hair-cloud, #4a6583)'],
]
export const roles = ['PM','开发','验收','设计','运维','云端']
export const faces = ['圆脸','鹅蛋脸','尖下巴']
export const eyes = ['圆眼','杏眼','凤眼','星点眼']
export const skins = [
  ['暖奶白','var(--avatar-skin, #fff1e8)'],['蜜桃','#ffecdf'],['暖杏','#f6c69d'],['小麦','#d99a70'],['棕褐','#b87959']
]
export type Look = AvatarLook
export const presets = roles.map((_,i)=>({hair:[0,1,2,3,1,0][i],color:i,item:[0,1,2,3,4,5][i],face:[0,2,1,0,1,1][i],skin:[0,0,0,0,0,0][i],eye:[0,2,0,3,2,0][i]}))
export function roleIndex(bot:Bot){
  return /devops|运维/i.test(bot.name) || bot.id.endsWith('-ops') ? 4 : roleMap[bot.role]
}
export const roleMap = {pm:0,dev:1,verify:2,design:3,inbox:4,plan:4}

export const lookKey = (bot: Bot) => JSON.stringify([bot.projectId, bot.id])

const choices = { hair: hairNames, color: palette, item: items, face: faces, skin: skins, eye: eyes }
function validLook(value: unknown): value is Look {
  if (!value || typeof value !== 'object') return false
  const { blush } = value as Look
  if (blush !== undefined && ![0, 1, 2].includes(blush)) return false
  return (Object.keys(choices) as (keyof typeof choices)[]).every(key => {
    const index = (value as Look)[key]
    return Number.isInteger(index) && index >= 0 && index < choices[key].length
  })
}

// Older installations saved looks only in this browser.
export function useBotLook(bot?: Bot) {
  const local = useLooks(state => bot ? state[lookKey(bot)] : undefined)
  return validLook(bot?.avatar?.look) ? bot.avatar.look : local
}

const useLooks = create<Record<string, Look>>()(
  persist(() => ({}), {
    name: 'cadora.avatar.looks.v1',
    merge(saved, current) {
      if (!saved || typeof saved !== 'object') return current
      return Object.fromEntries(Object.entries(saved).filter(([, look]) => validLook(look)))
    },
  }),
)
