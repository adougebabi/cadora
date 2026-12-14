import { useState } from 'react'
import { Check, Layers, RotateCcw, Shuffle } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import type { Bot } from '@/lib/types'
import { roleIndex } from './avatar-presets'
import { Portrait } from './portrait-art'
import { eyes, blush, hairNames, items, palette, presets, roles, states, type Look } from './portrait-options'

const layers = ['底色圆','后发','脸模','眼部','前刘海','配饰']
const tabs = ['脸模','发型','配饰','发色','图层']
const pick = (values:unknown[]) => Math.floor(Math.random()*values.length)
export function TeamPortraits({team,close}:{team:Bot[];close:()=>void}) {
  const [base, choose] = useState(0)
  const [look, edit] = useState<Look>(presets[base])
  const [tab, open] = useState(0)
  const [hidden, hide] = useState<number[]>([])
  function reset(i:number) {
    choose(i)
    edit(presets[i])
    hide([])
  }

  const [mood,setMood] = useState(0)
  function shuffle() {
    edit({hair:pick(hairNames),item:pick(items),color:pick(palette),eye:pick(eyes)})
    hide([])
  }
  function options(label:string, field:keyof Look, values:string[]) {
    return <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{label}</legend>
      <div className={'grid gap-2 '+(field==='hair'?'grid-cols-3':field==='item'?'grid-cols-4':'grid-cols-2')}>
        {values.map((name,i)=>{
          const checked = look[field]===i
          const variant = {...look,[field]:i}
          return <button key={name} aria-pressed={checked} onClick={()=>edit(variant)}
            className="relative flex min-h-11 min-w-0 flex-col items-center justify-center gap-1 rounded-xl border px-1 py-2 text-xs hover:bg-muted aria-pressed:border-foreground aria-pressed:bg-muted/50 sm:py-3">
            {field==='color'?<>
              <span className="grid size-10 place-items-center rounded-full" style={{background:palette[i][2]}}><span className="size-7 rounded-full" style={{background:palette[i][1]}}/></span>
              {name}<span className="font-mono text-[11px] text-muted-foreground">{palette[i].slice(1).join(' / ')}</span>
            </>:field==='eye'?<>
              <span className="flex h-14 w-full items-center justify-center rounded-lg bg-[#ffede3]"><Portrait detail look={variant} size={92} only={4}/></span>
              <span>{name}</span><span className="text-muted-foreground">{blush[i]}{i!==3&&'腮红'}</span>
            </>:<>
              <span className="grid w-full min-w-0 grid-cols-1 place-items-center [&>svg]:h-auto [&>svg]:max-w-full"><Portrait look={variant} size={field==='hair'?104:92} hidden={field==='hair'?[6]:[]}/></span>
              <span className="text-balance">{name}</span>
            </>}
            {checked && <Check className="absolute top-1 right-1 size-3.5 rounded-full bg-foreground p-0.5 text-background"/>}
          </button>
        })}
      </div>
    </fieldset>
  }
  const values = [palette[look.color][2], hairNames[look.hair], '固定圆脸 · 1.15:1',eyes[look.eye]+' · '+blush[look.eye],hairNames[look.hair],items[look.item]]
  return <Dialog open onOpenChange={v=>{if(!v)close()}}>
    <DialogContent className="block data-open:animate-none max-h-[94dvh] max-w-[calc(100%-1rem)] overflow-y-auto rounded-2xl p-0 sm:max-w-[min(880px,calc(100%-2rem))]">
      <header className="flex h-14 items-center gap-2 border-b px-4 sm:px-6">
        <Layers className="size-5"/><DialogTitle>模块化头像</DialogTitle><span className="text-sm text-muted-foreground">v2.0</span><span className="ml-1 text-xs text-muted-foreground">仅试搭</span>
      </header>
      <div className="space-y-3 p-3 sm:space-y-5 sm:px-6 sm:pb-6">
        <section>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="font-medium">Bot 默认搭配</h3>
            <Button onClick={shuffle} className="h-10 sm:h-9"><Shuffle/>随机搭配</Button>
          </div>
          <div className="grid grid-cols-6 gap-1 sm:gap-3">
            {roles.map((role,i)=><button key={role} aria-pressed={base===i} onClick={()=>reset(i)}
              className="flex min-w-0 flex-col items-center gap-1 rounded-xl border py-1 [&>svg]:max-w-full text-xs hover:bg-muted aria-pressed:border-foreground aria-pressed:bg-muted/50 md:flex-row sm:justify-center sm:gap-2 sm:py-2 sm:text-sm">
              <Portrait size={44} look={presets[i]}/><span>{role}</span>
            </button>)}
          </div>
        </section>
        <div className="grid gap-3 md:grid-cols-[37%_1fr] md:gap-7">
          <section className="contents md:block md:min-w-0 md:space-y-3">
            <div className="sticky top-0 z-10 flex items-center justify-around rounded-2xl bg-muted md:static md:bg-muted/50 p-3 md:flex-col md:gap-2 md:py-4">
              <div className="[&>svg]:size-28 md:[&>svg]:size-44">
                <Portrait size={192} motion={tab!==4} mood={mood} look={look} hidden={hidden}/>
              </div>
              <div className="min-w-0 space-y-1 text-center">
                <h3 className="text-base font-semibold">{team.filter(b=>roleIndex(b)===base).map(b=>b.name).join('、')||roles[base]}</h3>
                <p className="text-xs text-muted-foreground">{hairNames[look.hair]} · {items[look.item]}</p>
                <Button variant="ghost" size="sm" className="h-10 md:h-8" onClick={()=>reset(base)}><RotateCcw/>恢复默认</Button>
              </div>
            </div>
            <div>
              <div className="flex items-center justify-between text-sm font-medium">状态动作预览<span className="text-xs font-normal text-muted-foreground">不改变任务状态</span></div>
              <div className="mt-2 grid grid-cols-6 gap-1 md:grid-cols-3">
                {states.map((state,i)=><button key={state} className="h-11 rounded-lg bg-muted/60 text-xs hover:bg-muted aria-pressed:bg-foreground aria-pressed:text-background md:h-9"
                  aria-pressed={i===mood} onClick={()=>{setMood(i);if(tab===4){open(0);hide([])}}}>{state}</button>)}
              </div>
            </div>
            <div className="grid grid-cols-[auto_repeat(6,1fr)] items-center justify-items-center gap-y-2 text-xs text-muted-foreground">
              <span>实际尺寸</span>{roles.map(role=><span key={role}>{role}</span>)}
              {[16,20].map(size=><div className="contents" key={size}>
                <span>{size}px</span>{presets.map((p,i)=><Portrait key={roles[i]} size={size} look={base===i?look:p}/>)}
              </div>)}
            </div>
          </section>
          <section>
            <nav className="mb-4 flex border-b">{tabs.map((t,i)=><button key={t} aria-pressed={tab===i}
              onClick={()=>{open(i);hide([])}} className="h-11 flex-1 border-b-2 border-transparent text-muted-foreground aria-pressed:border-foreground aria-pressed:font-semibold aria-pressed:text-foreground">{t}</button>)}</nav>
            <div className="space-y-4 text-sm">
              {tab===0&&<>
                <div className="flex items-center gap-3 rounded-xl bg-muted/50 px-3 py-2">
                  <Portrait look={look} size={84} hidden={[1,2,5,6]}/>
                  <div className="space-y-1 text-xs text-muted-foreground">
                    <h3 className="text-sm font-medium text-foreground">固定圆润脸</h3>
                    <p>宽高比 1.15 : 1 · 向右下倾斜 6°</p>
                    <p>眼位 52% · 眼间距 42px</p>
                  </div>
                </div>
                {options('眼睛与腮红','eye',eyes)}
                <p className="text-xs text-muted-foreground">16px 仅保留眼睛和腮红点，20px 显示完整造型。</p>
              </>}
              {tab===1&&options('后发与前刘海同步切换','hair',hairNames)}
              {tab===2&&options('配饰','item',items)}
              {tab===3&&options('主发色 / 联动底色圆','color',palette.map(row=>row[0]))}
              {tab===4&&<><p>从底层到顶层，点击图层可在大图中隐藏或显示。</p>
                <div className="divide-y">{layers.map((name,i)=>{
                  const n=i+1, off=hidden.includes(n)
                  return <button key={name} aria-pressed={!off} className="flex min-h-14 w-full items-center gap-1 sm:gap-3 text-left hover:bg-muted aria-[pressed=false]:opacity-50"
                    onClick={()=>hide(off?hidden.filter(x=>x!==n):[...hidden,n])}>
                    <Portrait size={36} look={look} only={n}/>L{n} {name}
                    <span className="ml-auto text-right text-xs text-muted-foreground">{values[i]}</span>
                    <span className="w-5">{!off&&<Check className="size-4"/>}</span>
                  </button>
                })}</div></>}
            </div>
          </section>
        </div>
      </div>
    </DialogContent>
  </Dialog>
}
