import { useId, useState, type ReactNode } from 'react'
import { Check, Palette, RotateCcw, Shuffle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { ActionRow, Segmented } from '@/components/patterns'
import type { Bot } from '@/lib/types'
import { Pill } from '@/components/common'
import { useUpdateBot } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { Portrait } from './avatar'
import { eyes, faces, hairNames, items, moods, palette, presets, roles, roleIndex, skins, useBotLook, type AvatarMood, type Look } from './avatar-presets'

// Layout follows the v2.0 avatar prototype (T-348, .cadora/design/t-348.md): role presets on top, a large
// live preview with state and real-size checks on the left, and the parts in tabs on the right.

const descriptions = ['需求统筹', '功能开发', '质量验收', '界面设计', '运行维护']
const blushes = [['蜜桃粉', '#ffc7bb'], ['玫瑰红', '#f39998'], ['无腮红', '']]
const states = Object.keys(moods) as AvatarMood[]
const stateLabel = (state: AvatarMood) => ({ working: '工作', stuck: '受阻', offline: '休眠' } as Partial<Record<AvatarMood, string>>)[state] ?? moods[state]
const editorTabs = [['face', '脸型'], ['hair', '发型'], ['item', '配饰'], ['color', '发色'], ['layers', '图层']] as const
type EditorTab = typeof editorTabs[number][0]
const layers = ['底色圆', '后发', '脸模', '眼部', '前刘海', '配饰']
const same = (a: Look, b: Look) => (['hair', 'color', 'item', 'face', 'skin', 'eye'] as const).every(k => a[k] === b[k]) && (a.blush ?? 0) === (b.blush ?? 0)

/** One option tile: a picture on top, the name under it, a check when chosen. */
function Tile({ picked, pick, children, label, hint }: { picked: boolean; pick: () => void; children: ReactNode; label: string; hint?: string }) {
  return (
    <button type="button" aria-pressed={picked} onClick={pick}
      className="relative flex min-h-11 min-w-0 flex-col items-center justify-center gap-1 rounded-xl border px-1 py-2 text-xs transition-colors hover:bg-muted aria-pressed:border-foreground aria-pressed:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none">
      {children}
      <span className="max-w-full text-balance">{label}</span>
      {hint && <span className="font-mono text-[11px] text-muted-foreground">{hint}</span>}
      {picked && <Check aria-hidden className="absolute top-1 right-1 size-3.5 rounded-full bg-foreground p-0.5 text-background" />}
    </button>
  )
}

function Group({ label, cols, children }: { label: string; cols: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="space-y-2">
      <h4 className="text-xs font-medium text-muted-foreground">{label}</h4>
      <div className={cn('grid gap-2', cols)}>{children}</div>
    </div>
  )
}

function AvatarPanel({ tabsId, value, selected, className, children }: {
  tabsId: string; value: EditorTab; selected: EditorTab; className: string; children: ReactNode
}) {
  return (
    <div role="tabpanel" id={`${tabsId}-panel-${value}`} aria-labelledby={`${tabsId}-tab-${value}`}
      hidden={selected !== value} className={className}>
      {selected === value && children}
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
  const [mood, setMood] = useState<AvatarMood>(bot.status)
  const [tab, setTab] = useState<EditorTab>('face')
  const tabsId = useId()
  const [hidden, setHidden] = useState<number[]>([])
  const edit = (patch: Partial<Look>) => setLook({ ...look, ...patch })
  const bg = palette[base][1]

  function shuffle() {
    const pick = (n: number) => Math.floor(Math.random() * n)
    let next: Look
    do next = { hair: pick(hairNames.length), color: pick(palette.length), item: pick(items.length), face: pick(faces.length), skin: look.skin, eye: pick(eyes.length), blush: pick(blushes.length) }
    while (same(next, look))
    setLook(next)
    setHidden([])
  }
  function save() {
    update.mutate({ id: bot.id, patch: { avatar: { ...bot.avatar, look } } }, { onSuccess: close })
  }

  const layerValues = [roles[base] + '底色', hairNames[look.hair], `${faces[look.face]} · ${skins[look.skin][0]}`, `${eyes[look.eye]} · ${blushes[look.blush ?? 0][0]}`, hairNames[look.hair], items[look.item]]

  return (
    <Dialog open onOpenChange={open => { if (!open && !update.isPending) close() }}>
      <DialogContent className="flex max-h-[96dvh] max-w-[calc(100%-1rem)] flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-[calc(100%-2rem)] md:max-w-[880px] [&_[data-slot=dialog-close]]:size-11">
        <div className="flex min-h-15 items-center gap-3 border-b px-4 pr-14 md:px-6">
          <DialogTitle className="text-base md:text-lg">智能体形象搭配</DialogTitle>
          <Pill tone="neutral" className="bg-primary/10 text-primary-ink">{roles[base]} · {descriptions[base]}</Pill>
        </div>
        {/* A fieldset cannot reliably scroll inside a flex column (Chrome), so a div does the scrolling. */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <fieldset disabled={update.isPending} className="min-w-0 space-y-4 p-3 sm:p-4 md:space-y-5 md:px-6 md:pb-6">
          <section aria-labelledby="avatar-presets">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 id="avatar-presets" className="text-sm font-medium">默认搭配</h3>
              <Button variant="outline" size="touch" className="md:h-9" onClick={shuffle}><Shuffle />随机搭配</Button>
            </div>
            <div className="grid grid-cols-5 gap-1 sm:gap-3">
              {roles.map((role, i) => (
                <button key={role} type="button" aria-pressed={same(look, presets[i])} onClick={() => { setLook(presets[i]); setHidden([]) }}
                  className="flex min-h-11 min-w-0 flex-col items-center gap-1 rounded-xl border py-1.5 text-xs transition-colors hover:bg-muted aria-pressed:border-foreground aria-pressed:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none sm:flex-row sm:justify-center sm:gap-2 sm:py-2 sm:text-sm">
                  <Portrait still base={i} look={presets[i]} size={40} /><span>{role}</span>
                </button>
              ))}
            </div>
          </section>

          <div className="grid gap-4 md:grid-cols-[38%_1fr] md:gap-7">
            <section aria-label="预览" className="contents md:block md:min-w-0 md:space-y-4">
              <div className="sticky top-0 z-10 flex items-center justify-around gap-3 rounded-2xl p-3 md:static md:flex-col md:py-5" style={{ background: bg }}>
                <div className="size-28 md:size-44 [&_svg]:size-full!">
                  <Portrait base={base} look={look} mood={mood} size={176} hidden={hidden} />
                </div>
                <div className="min-w-0 space-y-1 text-center text-[#281f35]">
                  <h3 className="truncate text-base font-semibold">{bot.name}</h3>
                  <p className="text-xs opacity-70">{hairNames[look.hair]} · {items[look.item]}</p>
                  <Button variant="ghost" size="sm" className="h-10 text-inherit hover:bg-black/5 md:h-8" onClick={() => { setLook(presets[base]); setHidden([]) }}>
                    <RotateCcw />恢复默认
                  </Button>
                </div>
              </div>
              <div role="group" aria-labelledby="avatar-states">
                <div className="flex items-baseline justify-between text-sm font-medium">
                  <span id="avatar-states">状态动作预览</span><span className="text-xs font-normal text-muted-foreground">不改变任务状态</span>
                </div>
                <div className="mt-2 grid grid-cols-4 gap-1">
                  {states.map(state => (
                    <button key={state} type="button" aria-pressed={mood === state} onClick={() => setMood(state)}
                      className="h-11 rounded-lg bg-muted/60 text-xs transition-colors hover:bg-muted aria-pressed:bg-foreground aria-pressed:text-background focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none md:h-9">
                      {stateLabel(state)}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-[auto_repeat(5,1fr)] items-center justify-items-center gap-y-2 text-xs text-muted-foreground">
                <span className="justify-self-start">实际尺寸</span>
                {roles.map((role, i) => <span key={role} className={cn(i === base && 'font-medium text-foreground')}>{i === base ? '本 bot' : role}</span>)}
                {[16, 20].map(size => (
                  <div key={size} className="contents">
                    <span className="justify-self-start tabular-nums">{size}px</span>
                    {presets.map((preset, i) => <Portrait key={i} base={i} look={i === base ? look : preset} mood={i === base ? mood : 'idle'} size={size} />)}
                  </div>
                ))}
              </div>
            </section>

            <div className="min-w-0">
              <Segmented<EditorTab>
                as="tabs"
                label="头像部件"
                value={tab}
                onChange={value => { setTab(value); setHidden([]) }}
                options={editorTabs.map(([value, label]) => ({
                  value,
                  label,
                  id: `${tabsId}-tab-${value}`,
                  'aria-controls': `${tabsId}-panel-${value}`,
                }))}
              />
              <AvatarPanel tabsId={tabsId} selected={tab} value="face" className="space-y-4 pt-2">
                <Group label="脸型" cols="grid-cols-3">
                  {faces.map((name, i) => (
                    <Tile key={name} label={name} picked={look.face === i} pick={() => edit({ face: i })}>
                      <Portrait still base={base} look={{ ...look, face: i }} size={64} hidden={[1, 2, 5, 6]} />
                    </Tile>
                  ))}
                </Group>
                <Group label="眼睛" cols="grid-cols-4">
                  {eyes.map((name, i) => (
                    <Tile key={name} label={name} picked={look.eye === i} pick={() => edit({ eye: i })}>
                      <span className="flex h-12 w-full items-center justify-center overflow-hidden rounded-lg" style={{ background: skins[look.skin][1] }}>
                        <Portrait still base={base} look={{ ...look, eye: i }} size={120} only={4} />
                      </span>
                    </Tile>
                  ))}
                </Group>
                <Group label="腮红" cols="grid-cols-3">
                  {blushes.map(([name, hex], i) => (
                    <Tile key={name} label={name} picked={(look.blush ?? 0) === i} pick={() => edit({ blush: i })}>
                      <span className="size-6 rounded-full border" style={{ background: hex || 'transparent' }} />
                    </Tile>
                  ))}
                </Group>
                <Group label="肤色" cols="grid-cols-5">
                  {skins.map(([name, hex], i) => (
                    <Tile key={name} label={name} picked={look.skin === i} pick={() => edit({ skin: i })}>
                      <span className="size-6 rounded-full border" style={{ background: hex }} />
                    </Tile>
                  ))}
                </Group>
                <p className="text-xs text-muted-foreground">16px 只保留眼睛和腮红，星点眼的高光在 24px 以上才显示。</p>
              </AvatarPanel>
              <AvatarPanel tabsId={tabsId} selected={tab} value="hair" className="pt-2">
                <Group label="后发与前刘海同步切换" cols="grid-cols-2 sm:grid-cols-4">
                  {hairNames.map((name, i) => (
                    <Tile key={name} label={name} picked={look.hair === i} pick={() => edit({ hair: i })}>
                      <Portrait still base={base} look={{ ...look, hair: i }} size={80} hidden={[6]} />
                    </Tile>
                  ))}
                </Group>
              </AvatarPanel>
              <AvatarPanel tabsId={tabsId} selected={tab} value="item" className="pt-2">
                <Group label="配饰" cols="grid-cols-4">
                  {items.map((name, i) => (
                    <Tile key={name} label={name} picked={look.item === i} pick={() => edit({ item: i })}>
                      <Portrait still base={base} look={{ ...look, item: i }} size={64} />
                    </Tile>
                  ))}
                </Group>
              </AvatarPanel>
              <AvatarPanel tabsId={tabsId} selected={tab} value="color" className="pt-2">
                <Group label="发色" cols="grid-cols-2 sm:grid-cols-3">
                  {palette.map(([name, light, fill], i) => (
                    <Tile key={name} label={name} hint={fill.toUpperCase()} picked={look.color === i} pick={() => edit({ color: i })}>
                      <span className="grid size-10 place-items-center rounded-full" style={{ background: light }}>
                        <span className="size-6 rounded-full" style={{ background: fill }} />
                      </span>
                    </Tile>
                  ))}
                </Group>
              </AvatarPanel>
              <AvatarPanel tabsId={tabsId} selected={tab} value="layers" className="space-y-2 pt-2">
                <p className="text-xs text-muted-foreground">从底层到顶层，点一层可在大图里隐藏或显示，只影响预览。</p>
                <div className="divide-y">
                  {layers.map((name, i) => {
                    const n = i + 1, off = hidden.includes(n)
                    return (
                      <button key={name} type="button" aria-pressed={!off} onClick={() => setHidden(off ? hidden.filter(x => x !== n) : [...hidden, n])}
                        className="flex min-h-14 w-full items-center gap-2 text-left text-sm transition-colors hover:bg-muted aria-[pressed=false]:opacity-50 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none sm:gap-3">
                        <Portrait still base={base} look={look} size={36} only={n} />
                        <span className="tabular-nums">L{n} {name}</span>
                        <span className="ml-auto truncate text-right text-xs text-muted-foreground">{layerValues[i]}</span>
                        <span className="w-5 shrink-0">{!off && <Check aria-hidden className="size-4" />}</span>
                      </button>
                    )
                  })}
                </div>
              </AvatarPanel>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">保存后，群聊、看板和任务详情里的头像会一起更新。</p>
        </fieldset>
        </div>
        {update.isError && <p role="alert" className="px-4 pb-2 text-sm text-destructive md:px-6">头像保存失败，请重试</p>}
        <ActionRow
          className="border-t px-4 py-3 md:px-6"
          others={[{ disabled: update.isPending, onClick: close, children: '取消' }]}
          primary={{ busy: update.isPending, onClick: save, children: '保存并应用' }}
        />
      </DialogContent>
    </Dialog>
  )
}
