import { useState } from 'react'
import { Dices, Eye, EyeOff, Palette } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import type { Bot } from '@/lib/types'
import { Portrait } from './avatar'
import { faces, skins, eyes, hairNames, items, moods, palette, presets, roleIndex, roles, lookKey, useLooks } from './avatar-presets'

const layers = ['背景圆底','后发','脸型与肤色','眼睛状态','前刘海','配饰']
const tabs = ['素材库','分层结构','尺寸对照']
const option = 'flex min-h-11 flex-col items-center justify-center gap-1 rounded-xl text-xs hover:bg-muted aria-pressed:bg-primary/5 aria-pressed:ring-1 aria-pressed:ring-primary focus-visible:outline-ring'

export function AvatarBuilder({bot}:{bot:Bot}){
  const [open,setOpen]=useState(false)
  return <Dialog open={open} onOpenChange={setOpen}>
    <Button className="w-full" variant="outline" size="touch" onClick={()=>setOpen(true)}><Palette/>搭配头像</Button>
    <DialogContent className="flex max-h-[94dvh] flex-col gap-3 overflow-hidden sm:max-w-[min(1080px,94vw)]">
      <DialogTitle>搭配头像 · {bot.name}</DialogTitle>
      {open&&<Editor bot={bot} close={()=>setOpen(false)}/>}
    </DialogContent>
  </Dialog>
}

function Editor({bot,close}:{bot:Bot;close:()=>void}){
  const base=roleIndex(bot)
  const [look,setLook]=useState(useLooks.getState()[lookKey(bot)]??presets[base])
  const [mood,setMood]=useState<keyof typeof moods | null>(null)
  const [hidden,setHidden]=useState<number[]>([])
  const [tab,setTab]=useState(0)
  const props={look,base,mood:mood ?? bot.status}
  function change(patch:Partial<typeof look>){
    setLook({...look,...patch})
    setHidden([])
  }
  return <>
    <div className="grid min-h-0 grid-cols-1 grid-rows-[auto_minmax(0,1fr)] gap-3 overflow-y-auto lg:grid-rows-1 p-1 lg:grid-cols-[1fr_1.3fr_1fr] lg:gap-6">
      <section className="min-h-0 space-y-2 overflow-y-auto bg-popover lg:order-3 lg:space-y-4">
        <h3 className="hidden font-semibold lg:block">智能体形象搭配</h3>
        <div className="flex items-center justify-evenly gap-3 rounded-xl border p-2 lg:flex-col lg:p-4">
          <div className="max-lg:[&_svg]:size-24"><Portrait {...props} hidden={hidden} size={164}/></div>
          <div className="space-y-1 text-xs lg:text-center">
            <p className="font-medium">{hairNames[look.hair]} · {palette[look.color][0]}</p>
            <p>{items[look.item]} · {moods[props.mood]}</p>
            <Button size="touch" variant="outline" onClick={()=>change({hair:Math.floor(Math.random()*4),color:Math.floor(Math.random()*5),item:Math.floor(Math.random()*7),face:Math.floor(Math.random()*faces.length),skin:Math.floor(Math.random()*skins.length),eye:Math.floor(Math.random()*eyes.length)})}><Dices/>随机摇一摇</Button>
          </div>
        </div>
        <div className="grid grid-cols-3 border-b lg:hidden">{tabs.map((t,i)=><button key={t} aria-pressed={i===tab} className="h-11 text-muted-foreground aria-pressed:border-b-2 aria-pressed:border-primary aria-pressed:text-foreground" onClick={()=>setTab(i)}>{t}</button>)}</div>
        <div className={cn('space-y-2',tab!==2&&'max-lg:hidden')}>
          <h3 className="hidden font-semibold lg:block">原尺寸对照</h3>
          <div className="grid grid-cols-[auto_repeat(5,1fr)] items-center justify-items-center gap-y-2 text-xs text-muted-foreground">
            <span/>{[16,20,24,32,64].map(n=><span key={n}>{n}px</span>)}
            <span>完整</span>{[16,20,24,32,64].map(n=><Portrait key={n} {...props} size={n} small={false}/>)}
            <span>实际</span>{[16,20,24,32,64].map(n=><Portrait key={n} {...props} size={n}/>)}
          </div>
          <p className="text-xs leading-5 text-muted-foreground">20px 及以下放大脸和眼睛，保留发色色块和一件配饰剪影。24px 仅隐藏配饰，32px 起显示全部六层。</p>
          <div className="grid grid-cols-5 text-xs text-muted-foreground" aria-label="16px 角色预设">{roles.map((name,i)=>
            <div key={name} className="flex flex-col items-center gap-1"><Portrait base={i} look={presets[i]} size={16}/>{name}</div>
          )}</div>
        </div>
      </section>
      <section className={cn('min-h-0 space-y-3 overflow-y-auto p-1 pb-4',tab!==1&&'max-lg:hidden')}>
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">SVG 六层叠放结构</h3>
          {hidden.length>0&&<button className="text-xs text-primary hover:underline" onClick={()=>setHidden([])}>全部显示</button>}
        </div>
        <div className="divide-y">{[6,5,4,3,2,1].map(n=>{
          const off=hidden.includes(n)
          return <button key={n} aria-pressed={!off} onClick={()=>setHidden(off?hidden.filter(x=>x!==n):[...hidden,n])} className="flex h-[70px] w-full items-center gap-3 rounded-lg px-1 hover:bg-muted">
            <span style={{transform:'scaleY(.68) rotate(-10deg)'}} className={cn(off&&'opacity-30')}><Portrait {...props} size={88} only={n}/></span>
            <span className="text-xs text-muted-foreground">L{n}</span>{layers[n-1]}
            {off?<EyeOff className="ml-auto size-4 text-muted-foreground"/>:<Eye className="ml-auto size-4"/>}
          </button>
        })}</div>
      </section>
      <section className={cn('min-h-0 space-y-3 overflow-y-auto p-1 pb-4',tab!==0&&'max-lg:hidden')}>
        <h3 className="font-semibold">角色预设</h3>
        <div className="grid grid-cols-5 gap-1">{roles.map((name,i)=><button key={name} className={cn(option,'py-1')} aria-pressed={(Object.keys(look) as (keyof typeof look)[]).every(k=>look[k]===presets[i][k])} onClick={()=>change(presets[i])}><Portrait base={i} look={presets[i]} size={48}/>{name}</button>)}</div>
        <h3 className="font-semibold">发型与发色</h3>
        <div className="grid grid-cols-4 gap-1">{hairNames.map((name,hair)=><button key={name} className={option} aria-pressed={look.hair===hair} onClick={()=>change({hair})}><Portrait {...props} look={{...look,hair,item:7}} size={46} hidden={[1,4]}/>{name}</button>)}</div>
        <div className="grid grid-cols-5 gap-1">{palette.map(([name,,fill],color)=><button key={name} aria-label={name} title={name} className={option} aria-pressed={look.color===color} onClick={()=>change({color})}><span className="size-6 rounded-full" style={{background:fill}}/></button>)}</div>
        <h3 className="font-semibold">脸型</h3>
        <div className="grid grid-cols-3 gap-2">{faces.map((name,face)=>
          <button key={name} className={option} aria-pressed={look.face===face} onClick={()=>change({face})}>
            <Portrait {...props} look={{...look,face}} only={3} size={50}/>{name}
          </button>
        )}</div>
        <h3 className="font-semibold">肤色</h3>
        <div className="grid grid-cols-5 gap-1">{skins.map(([name,fill],skin)=>
          <button key={name} className={option} aria-pressed={look.skin===skin} onClick={()=>change({skin})}>
            <span className="size-6 rounded-full border" style={{background:fill}}/>{name}
          </button>
        )}</div>
        <h3 className="font-semibold">眼型</h3>
        <div className="grid grid-cols-3 gap-2">{eyes.map((name,eye)=>
          <button key={name} className={option} aria-pressed={look.eye===eye} onClick={()=>change({eye})}>
            <span className="flex h-7 shrink-0 items-center overflow-hidden"><Portrait {...props} look={{...look,eye}} mood="idle" size={80} only={4}/></span><span className="leading-5">{name}</span>
          </button>
        )}</div>
        <h3 className="font-semibold">眼镜与配饰</h3>
        <div className="grid grid-cols-4 gap-2">{items.map((name,item)=><button key={name} aria-pressed={look.item===item} className={option} onClick={()=>change({item})}><Portrait {...props} look={{...look,item}} size={44}/>{name}</button>)}</div>
        <h3 className="font-semibold">眼睛状态 <span className="text-xs font-normal text-muted-foreground">随运行状态变化 · 点击预览</span></h3>
        <div className="grid grid-cols-3 gap-2">{(Object.keys(moods) as (keyof typeof moods)[]).map(key=><button key={key} aria-pressed={key===props.mood} className={option} onClick={()=>{setMood(key);setHidden(hidden.filter(n=>n!==4))}}><span className="flex h-7 shrink-0 items-center overflow-hidden"><Portrait {...props} mood={key} size={68} only={4}/></span><span className="leading-5">{moods[key]}</span></button>)}</div>
      </section>
    </div>
    <div className="flex items-center justify-between gap-2 border-t pt-3">
      <Button variant="ghost" size="touch" onClick={()=>{change(presets[base]);setMood(null)}}>恢复默认</Button>
      <span className="text-xs text-muted-foreground">保留角色底色</span>
      <Button size="touch" onClick={()=>{useLooks.setState({[lookKey(bot)]:look});close()}}>应用搭配</Button>
    </div>
  </>
}
