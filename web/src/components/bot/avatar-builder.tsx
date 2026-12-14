import { useState, type ReactNode } from 'react'
import { Palette, Dices, Lightbulb, Scissors, Gem } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { Bot } from '@/lib/types'
import { Pill } from '@/components/common'
import { useUpdateBot } from '@/lib/queries'
import { Portrait } from './avatar'
import { eyes, hairNames, items, moods, palette, presets, roles, roleIndex, useBotLook, type Look } from './avatar-presets'

const colors = palette.map(([name, , hex]) => `${name} (${hex.toUpperCase()})`)
const blushes = ['蜜桃粉腮红', '玫瑰红腮红', '无腮红']
const features = eyes.flatMap(eye => blushes.map(blush => eye + ' + ' + blush))
const descriptions = ['需求统筹', '功能开发', '质量验收', '界面设计', '运行维护']
const states = Object.keys(moods) as (keyof typeof moods)[]

function Choice({ label, options, value, change, swatches, icon }: {
  label: string
  options: string[]
  value: number
  change: (index: number) => void
  icon?: ReactNode
  swatches?: string[]
}) {
  return (
    <div className="grid gap-1.5">
      <span className="text-xs font-medium">{label}</span>
      <Select value={options[value]} onValueChange={name => {
        if (name !== null) change(options.indexOf(name))
      }}>
        <SelectTrigger aria-label={label} className="w-full px-3 data-[size=default]:h-11 md:data-[size=default]:h-10">
          {icon}
          {swatches && <span className="size-3.5 rounded-full" style={{ background: swatches[value] }} />}
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((name, i) => (
            <SelectItem key={name} value={name} className="min-h-11">
              {swatches && <span className="size-3.5 rounded-full" style={{ background: swatches[i] }} />}
              {name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

export function AvatarBuilder({ bot }: { bot: Bot }) {
  const [open, setOpen] = useState(false)
  return <>
    <Button className="w-full" variant="outline" size="touch" onClick={() => setOpen(true)}>
      <Palette />搭配头像
    </Button>
    {open && <AvatarDialog key={bot.id} bot={bot} close={() => setOpen(false)} />}
  </>
}

export function AvatarDialog({ bot, close }: { bot: Bot; close: () => void }) {
  const base = roleIndex(bot)
  const saved = useBotLook(bot)
  const update = useUpdateBot()
  const [look, setLook] = useState<Look>(saved ?? presets[base])
  const [mood, setMood] = useState<keyof typeof moods>(bot.status)
  const [size, setSize] = useState(36)
  const labels = states.map(state => state === 'working' ? '工作' : moods[state])
  function shuffle() {
    const pick = (list: string[]) => Math.floor(Math.random() * list.length)
    const hair = pick(hairNames)
    const color = pick(colors)
    let item = pick(items)
    if (hair === look.hair && color === look.color && item === look.item) item = (item + 1) % items.length
    setLook({ ...look, hair, color, item })
  }
  function save() {
    update.mutate({ id: bot.id, patch: { avatar: { ...bot.avatar, look } } }, { onSuccess: close })
  }
  return (
    <Dialog open onOpenChange={open => { if (!open && !update.isPending) close() }}>
      <DialogContent className="flex max-h-[96dvh] max-w-[calc(100%-1rem)] flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-[calc(100%-2rem)] md:max-w-[840px] [&_[data-slot=dialog-close]]:size-11">
        <div className="flex min-h-15 items-center gap-3 border-b px-4 pr-14 md:px-7">
          <DialogTitle className="text-base md:text-lg">智能体形象搭配</DialogTitle>
          <Pill tone="neutral" className="bg-primary/10 text-primary">自定义形象</Pill>
        </div>
        <fieldset disabled={update.isPending} className="grid min-h-0 min-w-0 gap-4 overflow-y-auto p-4 md:grid-cols-[38%_1fr] md:gap-6 md:p-7">
          <div className="flex min-w-0 flex-col justify-center gap-2 md:gap-4 md:border-r md:pr-6">
            <div className="flex items-center justify-center gap-2">
              <strong className="truncate text-base font-semibold">{bot.name}</strong>
              <Pill tone="neutral" className="shrink-0 bg-primary/10 text-primary">{roles[base]} · {descriptions[base]}</Pill>
            </div>
            <div className="grid h-36 min-w-0 place-items-center rounded-2xl md:aspect-square md:h-auto md:w-full md:grid-cols-[minmax(0,1fr)] [&_svg]:size-36 md:[&_svg]:size-full" style={{ background: palette[base][1] }}>
              <Portrait base={base} look={look} mood={mood} size={256} />
            </div>
            <Button variant="outline" size="touch" onClick={shuffle}><Dices />随机摇一摇</Button>
            <div role="group" aria-label="头像预览尺寸" className="flex rounded-xl border bg-muted/50 p-0.5">
              {[36, 16].map(n => (
                <Button key={n} variant="ghost" aria-pressed={size === n} onClick={() => setSize(n)}
                  className="h-11 flex-1 gap-1 px-1 text-xs text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-xs">
                  {size === n && <span className="[&_svg]:size-full!" style={{ width: n, height: n }}><Portrait base={base} look={look} mood={mood} size={n} /></span>}
                  {n === 36 ? '36px 预览' : '16px 徽标预览'}
                </Button>
              ))}
            </div>
          </div>
          <div className="grid min-w-0 content-center gap-3 md:gap-4">
            <Choice label="发型" icon={<Scissors />} options={hairNames} value={look.hair} change={hair => setLook({ ...look, hair })} />
            <Choice label="发色" options={colors} swatches={palette.map(p => p[2])} value={look.color} change={color => setLook({ ...look, color })} />
            <Choice label="面部特征（眼睛 & 腮红）" options={features}
              value={look.eye * blushes.length + (look.blush ?? 0)}
              change={i => setLook({ ...look, eye: Math.floor(i / blushes.length), blush: i % blushes.length })} />
            <Choice label="配饰" icon={<Gem />} options={items} value={look.item} change={item => setLook({ ...look, item })} />
            <div className="grid gap-1">
              <Choice label="状态动作预览（不改变任务实际状态）" icon={<span className="size-2.5 rounded-full bg-muted-foreground" />} options={labels} value={states.indexOf(mood)} change={i => setMood(states[i])} />
              <div className="flex flex-wrap gap-x-1 md:gap-x-2">
                {states.map((state, i) => (
                  <Button key={state} variant="ghost" className="h-11 rounded-full p-0 hover:bg-transparent md:h-9"
                    aria-pressed={mood === state} onClick={() => setMood(state)}>
                    <span className={`rounded-full border px-2 py-1 text-xs md:px-3 ${mood === state ? 'border-primary/30 bg-primary/10 text-primary' : 'hover:bg-muted'}`}>{labels[i]}</span>
                  </Button>
                ))}
              </div>
            </div>
            <p className="flex items-start gap-1.5 text-xs leading-5 text-muted-foreground">
              <Lightbulb className="mt-0.5 size-4 shrink-0 text-warning" />保存后，群聊、看板和任务详情中的头像将同步更新
            </p>
          </div>
        </fieldset>
        {update.isError && <p role="alert" className="px-4 pb-2 text-sm text-destructive md:px-7">头像保存失败，请重试</p>}
        <div className="flex justify-end gap-3 border-t px-4 py-3 md:px-7 md:py-4">
          <Button variant="outline" size="touch" className="flex-1 md:flex-none" disabled={update.isPending} onClick={close}>取消</Button>
          <Button size="touch" className="flex-1 md:flex-none" disabled={update.isPending} onClick={save}>{update.isPending ? '保存中…' : '保存并应用'}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
