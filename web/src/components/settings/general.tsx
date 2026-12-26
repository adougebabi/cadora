import { useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { useSystemReducedMotion } from '@/components/bot/use-portrait-motion'
import { Portrait } from '@/components/bot/avatar'
import { memberAvatarMood, moods, presets, roleIndex, useBotLook, type AvatarMood } from '@/components/bot/avatar-presets'
import { Button } from '@/components/ui/button'
import { Control, PanelSection, SwitchField } from '@/components/patterns'
import { Select, SelectContent, SelectItem, SelectValue } from '@/components/ui/select'
import { useAllBots } from '@/lib/queries'
import { applyTheme, useUi, type Theme } from '@/store/ui'
import { toggleThemeWithCircle } from '@/lib/theme-transition'

const avatarStateLabels: Partial<Record<AvatarMood, string>> = { stuck: '受阻', offline: '休眠' }

const avatarStates = [
  ['idle', '轻轻呼吸、微微晃，每隔 4–5 秒眨一次眼'],
  ['working', '跟着节奏左右摆头，摆到一侧时眯一下眼'],
  ['thinking', '抬眼往上看，头从下巴处慢慢左右摆'],
  ['waiting', '轻轻歪向右侧，右眼略睁大'],
  ['stuck', '叉叉眼、波浪嘴，头顶绕着晕眩圈'],
  ['quota', '半睁着眼往下沉，时不时打个盹'],
  ['done', '弯眼张嘴笑，隔一会儿轻跳，星光一直闪'],
  ['offline', '闭眼慢慢呼吸，偶尔闪过几点微光'],
] as const satisfies ReadonlyArray<readonly [AvatarMood, string]>

function AvatarPreferences() {
  const [selected, select] = useState<AvatarMood>()
  const { data: bots } = useAllBots()
  const bot = bots?.find(bot => bot.role === 'pm' && !bot.deleted && bot.enabled)
  const base = bot ? roleIndex(bot) : 0
  const look = useBotLook(bot) ?? presets[base]
  const system = useSystemReducedMotion()
  const reduced = useUi(s => s.reduceAvatarMotion) || system
  const mood = selected ?? (bot ? memberAvatarMood(bot) : 'working')
  const description = avatarStates.find(([state]) => state === mood)?.[1]
  return (
    <div className="@container">
      <div className="flex min-h-40 items-center justify-center gap-4 px-3 py-4 sm:gap-7 sm:px-4">
        <Portrait base={base} look={look} size={112} mood={mood}/>
        <div className="w-52 min-w-0">
          <h3 className="text-lg font-semibold">{moods[mood]}</h3>
          <p className="mt-1 min-h-10 text-sm leading-5 text-muted-foreground">
            {reduced ? '仅显示当前状态的表情' : description}
          </p>
          <div role="group" aria-label="小头像预览" className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            {[16, 20].map(size => (
              <div key={size} className="flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                <Portrait size={size} base={base} look={look} mood={mood}/>
                <span>{size} px</span>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="grid grid-cols-4 gap-1 px-2 pb-3 @min-[600px]:grid-cols-8 sm:px-4" role="group" aria-label="选择头像状态">
        {avatarStates.map(([state]) => (
          <Button key={state} type="button" variant="ghost" aria-pressed={mood === state}
            onClick={() => select(state)}
            className="h-auto min-w-0 flex-col gap-1.5 rounded-xl px-1 py-2 text-xs font-normal text-muted-foreground aria-pressed:bg-muted aria-pressed:font-medium aria-pressed:text-foreground aria-pressed:ring-1 aria-pressed:ring-border">
            <span className="flex size-11 items-center justify-center @[480px]:size-14 [&_svg]:size-full!">
              <Portrait base={base} look={look} mood={state} size={56}/>
            </span>
            {avatarStateLabels[state] ?? moods[state]}
            <span aria-hidden className="flex items-center gap-1">
              {[16, 20].map(size => <Portrait key={size} base={base} look={look} mood={state} size={size}/>)}
            </span>
          </Button>
        ))}
      </div>
    </div>
  )
}

const themes = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
] as const satisfies ReadonlyArray<{ value: Theme; label: string }>

/** A small picture of the app in that theme: rail, three rows with a status dot, the first row highlighted. */
function ThemePreview({ theme }: { theme: Theme }) {
  const kind = theme === 'dark' ? 'dark' : 'light'
  const bar = `var(--ui-preview-${kind}-bar)`
  return (
    <span aria-hidden className="grid h-full grid-cols-[1fr_3fr] overflow-hidden rounded-(--ui-radius-inset)"
      style={{ background: theme === 'system' ? 'linear-gradient(135deg, var(--ui-preview-light-bg) 55%, var(--ui-preview-dark-bg) 55%)' : `var(--ui-preview-${kind}-bg)` }}>
      <span style={{ background: `var(--ui-preview-${kind}-rail)` }} />
      <span className="grid content-evenly px-[12%]">
        {[1, 2, 3].map(row => (
          <span key={row} className="flex items-center gap-(--ui-space-4) @[12rem]:gap-(--ui-space-8)">
            <span className="size-(--ui-space-12) shrink-0 rounded-(--ui-radius-pill) @[12rem]:size-(--ui-space-16)" style={{ background: `var(--ui-preview-dot-${row})` }} />
            <span className="h-(--ui-space-8) flex-1 rounded-(--ui-radius-pill)" style={{ background: row === 1 && theme === 'system' ? 'var(--ui-preview-accent)' : bar }} />
          </span>
        ))}
      </span>
    </span>
  )
}

function ThemeTiles({ value, onChange }: { value: Theme; onChange: (next: Theme) => void }) {
  const refs = useRef<Array<HTMLButtonElement | null>>([])
  const move = (index: number) => {
    const next = themes[(index + themes.length) % themes.length]
    onChange(next.value)
    refs.current[(index + themes.length) % themes.length]?.focus()
  }
  return (
    <div role="radiogroup" aria-label="界面主题" className="grid grid-cols-3 gap-(--ui-space-16)">
      {themes.map((option, index) => {
        const checked = option.value === value
        return (
          <button key={option.value} ref={element => { refs.current[index] = element }} type="button" role="radio" aria-checked={checked}
            tabIndex={checked ? 0 : -1} onClick={() => onChange(option.value)}
            onKeyDown={event => {
              if (event.key === 'ArrowRight' || event.key === 'ArrowDown') { event.preventDefault(); move(index + 1) }
              if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') { event.preventDefault(); move(index - 1) }
            }}
            className="group grid min-w-0 gap-(--ui-space-12) text-center outline-none">
            <span className="@container relative block aspect-[212/114] rounded-(--ui-radius-inset) border border-(--ui-border-card) p-0 transition-colors group-hover:border-(--ui-border-primary) group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-(--ui-focus) group-aria-checked:border-2 group-aria-checked:border-(--ui-primary)">
              <ThemePreview theme={option.value} />
              {checked && (
                <span className="absolute end-(--ui-space-8) bottom-(--ui-space-8) grid size-(--ui-space-24) place-items-center rounded-(--ui-radius-pill) bg-(--ui-preview-accent) text-(--ui-white)">
                  <Check aria-hidden className="size-(--ui-space-16)" />
                </span>
              )}
            </span>
            <span className="text-(length:--ui-text-2) font-medium text-(--ui-ink-2) group-aria-checked:text-(--ui-primary-ink)">{option.label}</span>
          </button>
        )
      })}
    </div>
  )
}

export function GeneralSettings() {
  const theme = useUi(s => s.theme)
  const setTheme = useUi(s => s.setTheme)
  const themeOrigin = useRef<HTMLDivElement>(null)
  const changeTheme = (next: Theme) => {
    const nextDark = next === 'dark' || (next === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
    const wasDark = document.documentElement.classList.contains('dark')
    if (nextDark === wasDark) {
      setTheme(next)
      return
    }
    toggleThemeWithCircle(() => {
      setTheme(next)
      applyTheme(next)
    }, themeOrigin.current, nextDark)
  }
  const reduced = useUi(s => s.reduceAvatarMotion)
  const setReduced = useUi(s => s.setReduceAvatarMotion)
  const system = useSystemReducedMotion()

  return (
    <div className="grid gap-(--ui-space-24)">
      <PanelSection title="界面主题">
        <p className="-mt-(--ui-space-4) text-(length:--ui-text-detail) text-(--ui-ink-3)">即时应用到整个 Cadora</p>
        <div ref={themeOrigin}>
          <ThemeTiles value={theme} onChange={changeTheme} />
        </div>
      </PanelSection>

      <PanelSection title="角色头像">
        <SwitchField
          id="reduce-avatar-motion"
          label="减少动态效果"
          hint={system ? '已跟随系统减少动态效果' : '开启后，所有头像保留表情，停止动作'}
          checked={reduced || system}
          disabled={system}
          onCheckedChange={setReduced}
        />
        <details className="group rounded-(--ui-radius-control) bg-muted px-(--ui-space-12)">
          <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 text-xs font-medium text-foreground">
            预览 8 种头像状态
            <span className="flex items-center gap-1 text-muted-foreground">
              <span className="group-open:hidden">展开</span>
              <span className="hidden group-open:inline">收起</span>
              <ChevronDown className="size-4 group-open:rotate-180" aria-hidden />
            </span>
          </summary>
          <p className="border-t pt-(--ui-space-12) text-xs text-muted-foreground">适用于群聊、成员列表和其他使用 Bot 头像的位置</p>
          <AvatarPreferences />
        </details>
      </PanelSection>

      <PanelSection title="多语言与地区">
        <div className="flex flex-wrap items-center justify-between gap-(--ui-space-12)">
          <label htmlFor="settings-language" className="font-medium text-foreground">界面语言</label>
          <Select value="zh-CN">
            <Control kind="select" id="settings-language" className="w-auto!">
              <SelectValue>简体中文</SelectValue>
            </Control>
            <SelectContent align="end">
              <SelectItem value="zh-CN">简体中文</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </PanelSection>
    </div>
  )
}
