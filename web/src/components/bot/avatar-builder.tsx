import { useState } from 'react'
import { Palette, WandSparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { Bot } from '@/lib/types'
import { Portrait } from './avatar'
import { eyes, hairNames, items, moods, palette, presets, roleIndex, useLooks, type Look } from './avatar-presets'

const colors = palette.map(([name]) => name)
const blushes = ['蜜桃', '玫瑰', '无腮红']
const states = Object.keys(moods) as (keyof typeof moods)[]

function Choice({ label, options, value, change, swatches }: {
  label: string
  options: string[]
  value: number
  change: (index: number) => void
  swatches?: string[]
}) {
  return (
    <Select value={options[value]} onValueChange={name => {
      if (name !== null) change(options.indexOf(name))
    }}>
      <SelectTrigger aria-label={label} className="w-full rounded-xl px-3 data-[size=default]:h-11">
        <span className="w-16 text-left text-muted-foreground">{label}</span>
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
  const [look, setLook] = useState<Look>(() => useLooks.getState()[bot.id] ?? presets[base])
  const [mood, setMood] = useState<keyof typeof moods>(bot.status)
  function shuffle() {
    const pick = (list: string[]) => Math.floor(Math.random() * list.length)
    const hair = pick(hairNames)
    const color = pick(colors)
    let item = pick(items)
    if (hair === look.hair && color === look.color && item === look.item) item = (item + 1) % items.length
    setLook({ ...look, hair, color, item })
  }
  function save() {
    useLooks.setState({ [bot.id]: look })
    close()
  }
  return (
    <Dialog open onOpenChange={open => { if (!open) close() }}>
      <DialogContent className="flex max-h-[94dvh] flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-[568px]">
        <DialogTitle className="border-b bg-muted/40 px-5 py-4 pr-12 text-base">智能体形象搭配</DialogTitle>
        <div className="grid min-h-0 gap-4 overflow-y-auto p-4 sm:grid-cols-[216px_1fr] sm:gap-5 sm:p-5">
          <div className="flex items-center justify-evenly gap-3 sm:flex-col sm:justify-center sm:gap-4 sm:border-r sm:pr-5">
            <div className="grid size-28 shrink-0 place-items-center rounded-2xl sm:size-[196px] max-sm:[&_svg]:size-28" style={{ background: palette[base][1] }}>
              <Portrait base={base} look={look} mood={mood} size={184} />
            </div>
            <div className="min-w-0 space-y-3 text-center sm:contents">
              <div className="truncate font-medium sm:order-first sm:max-w-full">{bot.name}</div>
              <Button variant="outline" size="touch" className="w-full" onClick={shuffle}><WandSparkles />随机摇一摇</Button>
            </div>
          </div>
          <div className="grid content-center gap-2.5">
            <Choice label="发型" options={hairNames} value={look.hair} change={hair => setLook({ ...look, hair })} />
            <Choice label="发色" options={colors} swatches={palette.map(p => p[2])} value={look.color} change={color => setLook({ ...look, color })} />
            <Choice label="眼睛" options={eyes} value={look.eye} change={eye => setLook({ ...look, eye })} />
            <Choice label="腮红" options={blushes} value={look.blush ?? 0} change={blush => setLook({ ...look, blush })} />
            <Choice label="配饰" options={items} value={look.item} change={item => setLook({ ...look, item })} />
            <Choice label="状态预览" options={Object.values(moods)} value={states.indexOf(mood)} change={i => setMood(states[i])} />
            <p className="text-xs text-muted-foreground">仅预览眼睛形态，不改变任务状态。</p>
          </div>
        </div>
        <div className="flex justify-end gap-3 border-t px-5 py-3">
          <Button variant="outline" size="touch" className="flex-1 sm:flex-none sm:px-7" onClick={close}>取消</Button>
          <Button size="touch" className="flex-1 sm:flex-none sm:px-7" onClick={save}>保存</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
