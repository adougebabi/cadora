import { useState } from 'react'
import { Check, Layers, RotateCcw } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import type { Bot } from '@/lib/types'
import { Portrait } from './avatar'
import { eyes, faces, hairNames, items, palette, presets, roles, roleIndex, skins, type Look } from './avatar-presets'

const layers = ['底色圆','后发','脸模','眼部','前刘海','配饰']
const blush = ['蜜桃粉','玫瑰红','无腮红']
const tabs = ['脸模','发型','配饰','发色','图层']
const names = (list:string[][]) => list.map(row => row[0])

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
  function options(label:string, field:keyof Look, values:string[], colors?:string[]) {
    return <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{label}</legend>
      <div className="grid gap-2" style={{gridTemplateColumns:'repeat('+ (values.length===8?4:values.length) +',minmax(0,1fr))'}}>
        {values.map((name,i)=>{
          const checked = (look[field]??0)===i
          const variant = {...look,[field]:i}
          return <button key={name} aria-pressed={checked} onClick={()=>edit(variant)}
            className="relative flex min-h-11 min-w-0 [&>svg:first-child:not(.lucide)]:max-w-full flex-col items-center justify-center gap-1 rounded-xl border py-2 text-xs hover:bg-muted aria-pressed:border-foreground aria-pressed:bg-muted/70">
            {colors ? <span className="size-6 rounded-full ring-1 ring-foreground/10" style={{background:colors[i]}}/> :
              field!=='blush' && <Portrait base={base} look={variant} size={field==='hair'?62:52}
                hidden={field==='face'||field==='eye'?[1,2,5,6]:field==='hair'?[6]:[]}/>}
            {name}
            {checked && !colors && field!=='blush' && <Check className="absolute top-1.5 right-1.5 size-3.5"/>}
          </button>
        })}
      </div>
    </fieldset>
  }
  const values = [palette[base][1], hairNames[look.hair], faces[look.face]+' · '+skins[look.skin][0],eyes[look.eye],hairNames[look.hair],items[look.item]]
  return <Dialog open onOpenChange={v=>{if(!v)close()}}>
    <DialogContent className="block max-h-[94dvh] max-w-[calc(100%-1rem)] overflow-y-auto rounded-2xl p-0 sm:max-w-[880px]">
      <header className="flex h-14 items-center gap-2 border-b px-4 sm:px-6">
        <Layers className="size-5"/><DialogTitle>模块化头像</DialogTitle><span className="text-sm text-muted-foreground">v2.0</span><span className="ml-1 text-xs text-muted-foreground">仅试搭</span>
      </header>
      <div className="space-y-5 p-4 sm:p-6">
        <section>
          <h3 className="mb-3 font-medium">Bot 默认搭配</h3>
          <div className="grid grid-cols-5 gap-1.5 sm:gap-3">
            {roles.map((role,i)=><button key={role} aria-pressed={base===i} onClick={()=>reset(i)}
              className="flex flex-col items-center gap-1 rounded-xl border py-2 text-xs hover:bg-muted aria-pressed:border-foreground aria-pressed:bg-muted/50 sm:flex-row sm:justify-center sm:gap-3 sm:py-3 sm:text-sm">
              <Portrait size={44} base={i} look={presets[i]}/><span>{role}</span>
            </button>)}
          </div>
        </section>
        <div className="grid gap-5 md:grid-cols-[36%_1fr] md:gap-7">
          <section className="min-w-0 space-y-4">
            <div className="flex items-center justify-around rounded-2xl bg-muted/50 p-3 md:flex-col md:gap-4 md:py-6">
              <div className="[&>svg]:size-28 md:[&>svg]:size-48">
                <Portrait base={base} size={192} look={look} hidden={hidden}/>
              </div>
              <div className="space-y-2 text-center">
                <h3 className="text-base font-semibold">{team.filter(b=>roleIndex(b)===base).map(b=>b.name).join('、')||roles[base]}</h3>
                <p className="text-xs text-muted-foreground">{hairNames[look.hair]} · {items[look.item]}</p>
                <Button variant="ghost" size="sm" onClick={()=>reset(base)}><RotateCcw/>恢复默认</Button>
              </div>
            </div>
            <div className="grid grid-cols-[auto_repeat(5,1fr)] items-center justify-items-center gap-y-2 text-xs text-muted-foreground">
              <span>实际尺寸</span>{roles.map(role=><span key={role}>{role}</span>)}
              {[16,20].map(size=><div className="contents" key={size}>
                <span>{size}px</span>{presets.map((p,i)=><Portrait key={roles[i]} base={i} size={size} look={base===i?look:p}/>)}
              </div>)}
            </div>
          </section>
          <section>
            <nav className="mb-4 flex border-b">{tabs.map((t,i)=><button key={t} aria-pressed={tab===i}
              onClick={()=>{open(i);hide([])}} className="h-11 flex-1 border-b-2 border-transparent text-muted-foreground aria-pressed:border-foreground aria-pressed:font-semibold aria-pressed:text-foreground">{t}</button>)}</nav>
            <div className="space-y-4">
              {tab===0&&<>
                {options('脸型','face',faces)}
                {options('肤色','skin',names(skins),skins.map(s=>s[1]))}
                {options('眼型','eye',eyes)}
                {options('腮红','blush',blush)}
              </>}
              {tab===1&&<>{options('发型','hair',hairNames)}<p>后发和前刘海成套切换，发色保持不变。</p></>}
              {tab===2&&options('配饰','item',items)}
              {tab===3&&<>
                {options('发色','color',names(palette),palette.map(p=>p[2]))}
                <p>发色同步改变后发、刘海、面部轮廓与眼睛颜色。底色跟随角色，肤色和腮红单独选择。</p>
                {['主发色','轮廓与眼睛','高光'].map((label,i)=><div className="flex items-center gap-3" key={label}><span className="size-5 rounded-full" style={{background:palette[look.color][i+2]}}/>{label}<code>{palette[look.color][i+2]}</code></div>)}
              </>}
              {tab===4&&<><p>从底层到顶层，点击图层可在大图中隐藏或显示。</p>
                <div className="divide-y">{layers.map((name,i)=>{
                  const n=i+1, off=hidden.includes(n)
                  return <button key={name} aria-pressed={!off} className="flex min-h-14 w-full items-center gap-3 text-left hover:bg-muted aria-[pressed=false]:opacity-50"
                    onClick={()=>hide(off?hidden.filter(x=>x!==n):[...hidden,n])}>
                    <Portrait base={base} size={40} look={look} only={n}/>L{n} {name}
                    <span className="ml-auto text-xs text-muted-foreground">{values[i]}</span>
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
