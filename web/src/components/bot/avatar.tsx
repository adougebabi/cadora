import { useUi } from '@/store/ui'
import { usePortraitMotion, useSystemReducedMotion } from './use-portrait-motion'
import { cn } from '@/lib/utils'
import type { Bot, Role } from '@/lib/types'
import { skins, palette, presets, roleIndex, memberAvatarMood, roleMap, useBotLook, eyeShape, type Look, type AvatarMood } from './avatar-presets'

const blinkStyles = `
  .portrait.portrait-motion[data-blinking] .portrait-blink-eye {
    transform: scale(1.4, .16);
  }
  .portrait.portrait-motion[data-mini][data-blinking] .portrait-blink-eye {
    transform: scale(1.4, .28);
  }
`

function Expression({ mini, eye, ink }: { mini: boolean; eye: number; ink: string }) {
  const color = mini ? '#14101b' : ink
  const width = [6, 8, 7, 8][eye]
  const height = [12, 12, 10, 12.5][eye]
  // Star-point eyes: two white highlights, dropped below 24px where they would only blur the eye.
  const sparkle = eye === 3 && !mini
  return (
    <g className="portrait-expression" stroke={color} fill="none" strokeLinecap="round" strokeLinejoin="round">
      <g className="eyes">
        {(mini ? [5.5, 10.5] : [35, 65]).map((x, i) => (
          <g key={x} transform={mini ? `translate(${x} 10.9) scale(.3)` : `translate(${x} 60)`}
            strokeWidth={mini ? 3.4 : 2.8}>
            <g data-eye="open">
              <g className={cn('portrait-open-eyes portrait-blink-eye', i === 1 && 'portrait-right-eye')}>
                <rect x={-width / 2} y={-height / 2} width={width} height={height} rx={width / 2} fill={color} stroke="none"/>
                {sparkle && <g fill="#fff" stroke="none">
                  <circle cx="-1.3" cy="-3" r="1.7"/>
                  <circle cx="1.6" cy="2.9" r=".85"/>
                </g>}
              </g>
            </g>
            <path data-eye="cross" strokeWidth={mini ? 4.4 : 2.6} d="M-4.5 -4.5L4.5 4.5M4.5 -4.5L-4.5 4.5"/>
            <path data-eye="smile" d="M-6 2Q0 -9 6 2"/>
            <g data-eye="tired">
              {!mini && <path strokeWidth="1.6" d={i ? 'M-5 -6Q0 -6 4 -8' : 'M-4 -8Q0 -6 5 -6'}/>}
              <path d="M-5 -1Q0 0 5 -1Q4 5 0 5Q-4 5 -5 -1Z" fill="#fff7f4" strokeWidth="1.1"/>
              <path d="M-3 -.5H3V1Q3 4 0 4Q-3 4 -3 1Z" fill={color} stroke="none"/>
              <path d="M-5 -1Q0 0 5 -1" strokeWidth={mini ? 3 : 2}/>
            </g>
            <path data-eye="closed" d="M-6 -1Q0 5 6 -1"/>
          </g>
        ))}
      </g>
      <g transform={mini ? 'translate(8 13.9) scale(.2)' : 'translate(50 73)'} strokeWidth={mini ? 2.8 : 1.8}>
        <path data-mouth="focus" d="M-3 0H3"/>
        <path data-mouth="rest" d="M-4 0Q0 3.5 4 0"/>
        <path data-mouth="hmm" d={mini ? 'M-2 0H3' : 'M-1 .4H2.6'}/>
        <path data-mouth="tired" fill={mini ? ink : '#f39998'} d="M-3.6 1.6Q0 -2.6 3.6 1.6Q2.8 4.2 0 4.2Q-2.8 4.2 -3.6 1.6Z"/>
        <path data-mouth="cross" d={mini ? 'M-4 .5Q-2 -1.5 0 .5T4 .5' : 'M-5 .6Q-3.75 -1.4 -2.5 .6T0 .6T2.5 .6T5 .6'}/>
        <path data-mouth="smile" fill={mini ? ink : '#f39998'} d="M-5 -3Q0 -2 5 -3C5 7 -5 7 -5 -3Z"/>
      </g>
    </g>
  )
}

const back = [
  'M12 84 Q8 69 12 44 C16 -4 82 -2 88 42 Q92 65 86 83 L83 76 L80 87 Q52 80 23 87 L20 80 L18 87Z',
  'M14 60 L6 64 Q11 58 9 49 L5 52 Q10 42 13 30 L6 32 Q17 28 22 19 Q27 11 43 12 Q33 11 29 6 Q35 8 46 7 Q62 5 68 16 Q77 16 85 24 L94 28 L87 29 Q90 43 96 47 L90 46 L95 57 L88 54 L90 67 L84 62 L81 75 L77 70 L72 83 L69 76 L27 81 L27 86 L20 75 L18 80Z',
  'M16 67 C-3 7 75 -12 87 38 Q94 63 80 74 L72 81 L26 77Z',
  'M15 38 C20 0 78 -2 85 37 C87 51 99 51 91 66 Q88 73 94 75 Q90 78 85 75 Q88 83 79 87 L81 83 Q75 91 66 88 L71 82 L29 80 Q29 89 19 87 L23 84 Q15 86 13 76 Q7 77 6 69 Q11 74 11 68 C0 53 14 52 15 38Z'
]
const fringe = [
  'M20 84 Q11 69 14 43 C16 1 82 0 87 41 Q91 66 80 85 L81 77 L76 86 Q80 68 77 50 L73 50 L71 36 L70 50 L53 49 L54 42 L50 49 L42 49 L44 35 L39 49 L27 51 Q23 73 29 86 L23 80 L25 87Z',
  'M18 62 Q6 37 25 20 Q35 10 54 12 Q58 5 54 2 Q64 6 59 14 Q83 14 88 37 L83 34 L87 54 L81 48 L79 62 Q75 48 69 40 L65 47 L65 32 Q61 49 46 54 Q50 45 46 32 Q39 46 27 50 L31 41 L21 50Z',
  'M28 85 Q12 75 13 47 C15 2 78 -2 86 40 Q90 58 78 74 Q82 59 76 44 L72 50 L72 35 Q70 46 62 51 L54 49 L56 39 Q51 48 44 49 Q48 41 46 32 Q40 45 26 51 L32 42 Q18 57 28 85Z',
  'M25 83 C31 72 12 70 18 53 Q9 64 16 70 Q5 61 14 48 C20 32 15 17 43 12 Q78 5 83 40 C85 53 95 55 84 69 Q79 76 85 78 Q78 80 76 73 Q70 80 76 86 Q65 83 74 68 Q82 58 74 47 L70 53 Q73 44 66 37 Q65 49 55 51 L57 46 Q51 53 44 52 Q50 45 46 36 Q42 45 32 49 L35 43 Q17 55 31 68 L25 66 Q32 78 25 83Z'
]

function Accessory({item}:{item:number}){
  switch (item) {
    case 0: return <g transform="rotate(-31 28 24)" fill="#ffd271" stroke="#754021"><path d="M17 15L23 22L27 12L32 22L39 15L36 28Q28 31 19 28Z"/><path d="M20 26H36M25 24L27 19" stroke="#fff2ba" strokeWidth="2"/>{[[17,15],[27,12],[39,15]].map(([x,y])=><circle key={x} cx={x} cy={y} r="1.6"/>)}</g>
    case 1: return <g stroke="#243451" fill="#adc6e4"><path d="M13 56C6 0 91 -8 88 54" fill="none" strokeWidth="5"/><path d="M13 56C6 0 91 -8 88 54" fill="none" stroke="#ccdbf3" strokeWidth="2.6"/>{[13,87].map(x=><g key={x}><rect x={x-6} y="50" width="13" height="21" rx="6" fill="#60759b"/><ellipse cx={x} cy="60" rx="5" ry="8"/><path d={`M${x-3} 60q0-5 3-5`} fill="none" stroke="white"/></g>)}<path d="M87 71Q86 83 75 84" fill="none" strokeWidth="2"/><rect x="69" y="82" width="8" height="4" rx="2" fill="#455776"/></g>
    case 2: return <g transform="rotate(-22 27 34)"><path stroke="#a6d1b3" strokeWidth="2" d="M16 31L36 36"/><path fill="#79cd9c" d="M20 28L27 25L34 28Q34 39 27 42Q20 39 20 28Z"/><path stroke="white" strokeWidth="2" fill="none" d="M23 33L26 36L31 31"/></g>
    case 3: return <g transform="rotate(-32 31 23)" fill="#f5dfbf" stroke="#774337"><path d="M28 14V8Q30 6 32 8V14"/><ellipse cx="31" cy="21" rx="25" ry="10"/><path d="M8 21Q25 30 54 19Q51 32 28 31Q11 30 8 21" fill="#d8b08e"/></g>
    case 4: return <g stroke="#573423"><path fill="#dbe1e9" d="M16 34L28 38Q32 34 35 39L31 39L32 42L35 43Q31 47 27 41L15 37Z"/><path fill="#ffdc7b" d="M31 22L34 26L39 25L37 30L39 34L33 33L30 37L29 31L24 29L29 26Z"/></g>
    case 5: return <g stroke="#302a43" fill="none"><path strokeWidth="2.5" d="M20 55Q33 52 47 55Q50 58 53 55Q66 52 80 55"/><path d="M22 55Q22 70 34 70Q47 70 47 55M53 55Q53 70 66 70Q78 70 78 55"/></g>
    case 6: return <g stroke="#283552" strokeWidth="2"><path d="M14 30H86" strokeWidth="6"/><path fill="#b5d8ec" d="M22 24Q50 18 78 24Q80 45 58 39Q50 31 42 39Q20 45 22 24Z"/><path stroke="white" d="M30 34L37 25M35 35L40 28M60 33L65 25"/></g>
    default: return null
  }
}

const facePaths = [
  'M18 55C18 12 82 12 82 55C82 96 18 96 18 55Z',
  'M21 53C21 11 79 11 79 53C79 99 21 99 21 53Z',
  'M19 53C19 12 81 12 81 53C81 71 60 84 50 84S19 71 19 53Z'
]

// Flat shapes on a 16-unit grid keep the face readable at inline sizes.
const miniBack = [
  'M1 13V8C1 -1 15 -1 15 8V13Z',
  'M2 11L.5 6L3 4L2 2H7L9 .5L14 4L15.5 9L13 12Z',
  'M2 10C0 -2 16 -2 14 10Z',
  'M2 7C2 -1 14 -1 14 7Q18 13 11 14H5Q-2 13 2 7Z',
]
const miniFace = [
  'M2 9C2 2 14 2 14 9C14 16.5 2 16.5 2 9Z',
  'M2.5 9C2.5 2 13.5 2 13.5 9C13.5 17 2.5 17 2.5 9Z',
  'M2 9C2 2 14 2 14 9C14 12 10 15 8 15S2 12 2 9Z',
]
const miniFringe = [
  'M2 8V5L8 2L14 5V8H10L9 6L8 8Z',
  'M2 9V5L8 2L14 5V8L11 6L7 8V6Z',
  'M2 8V5L8 2L14 5V8L9 6L8 8Z',
  'M2 9V5L8 2L14 5V8Q12 8 11 6Q8 9 6 7Z',
]
function MiniAccessory({item}:{item:number}){
  switch (item) {
    case 0: return <path fill="#ffd271" stroke="#754021" strokeWidth=".6" d="M2 1L4.5 3L6 .4L7.5 3L10 1L9 5.5H3Z"/>
    case 1: return <g fill="#adc6e4" stroke="#243451" strokeWidth="1"><path d="M1.5 9C1.5 -1 14.5 -1 14.5 9" fill="none"/><rect x=".6" y="7" width="2.7" height="5" rx="1"/><rect x="12.7" y="7" width="2.7" height="5" rx="1"/></g>
    case 2: return <path fill="#79cd9c" stroke="white" strokeWidth=".9" d="M2 3L5 2L8 3Q8 6 5 7.5Q2 6 2 3Z"/>
    case 3: return <ellipse cx="6" cy="3.5" rx="5.5" ry="2.5" transform="rotate(-20 6 3.5)" fill="#f5dfbf" stroke="#774337" strokeWidth=".6"/>
    case 4: return <path fill="#dbe1e9" stroke="#573423" strokeWidth=".5" d="M2 6L5 3Q5 0 8 1L7 2.5L8 3.5L9.5 2Q10 5 6.5 5L4 7.5Z"/>
    case 5: return <path fill="none" stroke="#302a43" strokeWidth=".9" d="M2 11V8.5H7V10H9V8.5H14V11"/>
    case 6: return <path fill="#b5d8ec" stroke="#283552" strokeWidth=".7" d="M2 3H14V6H10L8 5L6 6H2Z"/>
    default: return null
  }
}

/** `still` draws the current expression without motion, for option thumbnails that sit many to a screen. */
export function Portrait({look,base,mood='idle',size,hidden=[],small=size<=24,only,still=false}:{
  look:Look;base:number;mood?:AvatarMood;size:number;hidden?:number[];small?:boolean;only?:number;still?:boolean
}){
  const systemReduced = useSystemReducedMotion()
  const reducedMotion = useUi(s => s.reduceAvatarMotion) || systemReduced
  const {hair,color,item,face,skin,eye}=look
  const [,,fill,ink,shine,miniHair]=palette[color]
  const show=(n:number)=>only===undefined?!hidden.includes(n):only===n
  const active = !reducedMotion && only === undefined && !still
  const mini = size <= 20
  const ref = usePortraitMotion(mood, mini, active, show(4), size)
  const className = cn('portrait block shrink-0 overflow-hidden', active && 'portrait-motion')
  const expression = show(4) && <Expression {...{ mini, eye, ink }}/>
  const portrait = mini ? <svg aria-hidden width={size} height={size} viewBox="0 0 16 16" ref={ref} className={className} data-mood={mood} data-eye-shape={eyeShape[mood] ?? 'open'} data-mini="true">
    {show(1)&&<circle cx="8" cy="8" r="8" fill={palette[base][1]}/>}
    <g>
      {show(2)&&<g fill={miniHair}>
        <path d={miniBack[hair]}/>
        {hair===2&&<><circle cx="3" cy="4" r="2.5"/><circle cx="13" cy="4" r="2.5"/></>}
      </g>}
      {show(3)&&<path d={miniFace[face]} fill={skins[skin][1]}/>}
      {expression}
      {show(5)&&<path d={miniFringe[hair]} fill={miniHair}/>}
      {show(6)&&<MiniAccessory item={item}/>}
    </g>
  </svg> : <svg aria-hidden width={size} height={size} viewBox="0 0 100 100" ref={ref} className={className} data-mood={mood} data-eye-shape={eyeShape[mood] ?? 'open'} strokeLinecap="round" strokeLinejoin="round">
    <g>
      {show(1)&&<circle r="50" cx="50" cy="50" fill={palette[base][1]}/>}
      <g className="portrait-head" style={{ transformOrigin: 'center' }}>
        <g transform={only === 4 ? 'translate(0 -10)' : 'translate(4 5) scale(.92)'} fill={fill} stroke={ink} strokeWidth="1">
          {show(2)&&<g className="portrait-layer portrait-hair">
            {hair===2&&[18,82].map(x=><g key={x} transform={`translate(${x} 74)`}><circle r="12"/><path d="M-12 2Q-7 -10 7 -8M-8 9Q-8 -2 11 -4M0 12Q2 2 11 1" fill="none"/></g>)}
            <path d={back[hair]}/><path fill={ink} opacity=".42" d="M18 56Q48 23 82 53L74 76L25 77Z"/>
          </g>}
          <g className="portrait-layer">
            {show(3)&&<g fill={skins[skin][1]} stroke={ink}>
              <path d="M23 56C9 53 15 72 25 69M77 56C91 53 85 72 75 69"/>
              <path d={facePaths[face]}/>
              {look.blush!==2&&[28,72].map(x=><ellipse key={x} cx={x} cy="69" rx="4.8" ry="2.6" fill={look.blush===1?"#f39998":"#ffc7bb"} stroke="none"/>)}
            </g>}
            {expression}
          </g>
          {show(5)&&<g className="portrait-layer portrait-hair">
            <path d={fringe[hair]}/>
            <path fill={shine} stroke="none" opacity=".8" d="M20 36Q22 28 30 25L28 30L33 27L28 34L25 33ZM56 28L60 23L60 28L63 26L62 33ZM69 30L70 26L75 32L74 35Z"/>
            <path fill="none" opacity=".55" strokeWidth=".7" d="M31 39Q34 26 43 21M52 22Q57 24 58 33M76 36Q79 41 78 47"/>
          </g>}
          {!small&&show(6)&&<g className="portrait-layer portrait-accessory"><Accessory item={item}/></g>}
        </g>
      </g>
    </g>
    {active && show(1) && <>
      <g className="portrait-sparkles portrait-done-sparkles" fill="#ffe18c" stroke="#b97934" strokeWidth="1.25">
        <path opacity="0" d="M84 6Q85.5 13.5 93 15Q85.5 16.5 84 24Q82.5 16.5 75 15Q82.5 13.5 84 6Z"/>
        <path opacity="0" d="M15 12Q16.4 18.6 23 20Q16.4 21.4 15 28Q13.6 21.4 7 20Q13.6 18.6 15 12Z"/>
        <path opacity="0" d="M93 40Q94 44 98 45Q94 46 93 50Q92 46 88 45Q92 44 93 40Z"/>
        <path opacity="0" d="M8 64Q9 68 13 69Q9 70 8 74Q7 70 3 69Q7 68 8 64Z"/>
      </g>
      <g className="portrait-sparkles portrait-sleep-sparkles" fill="#fff" stroke="#9985bb" strokeWidth="1.25">
        <path opacity="0" d="M85 8Q86.2 13.8 92 15Q86.2 16.2 85 22Q83.8 16.2 78 15Q83.8 13.8 85 8Z"/>
        <path opacity="0" d="M93 21Q93.8 24.2 97 25Q93.8 25.8 93 29Q92.2 25.8 89 25Q92.2 24.2 93 21Z"/>
      </g>
      {/* Swirls drawn at the origin; the motion hook moves them round the head. */}
      <g className="portrait-dizzy" fill="none" stroke={ink} strokeWidth="1.8">
        {[0, 1, 2].map(i => <path key={i} opacity="0" d="M-5 1.5A5 4 0 1 1 4.5 -.5A3 2.6 0 1 1 -1 -1.5"/>)}
      </g>
    </>}
  </svg>
  return <>
    {active && <style href="cadora-portrait-blink" precedence="default">{blinkStyles}</style>}
    {portrait}
  </>
}

export function BotAvatar({role,mood,size=40,className,label,bot}:{role:Role|'inbox';seed?:number;shape?:string;mood?:AvatarMood;size?:number;className?:string;label?:string;bot?:Bot}){
  const base=bot?roleIndex(bot):roleMap[role]
  const look=useBotLook(bot)
  return <span role={label?'img':undefined} aria-label={label} aria-hidden={!label} className={cn('inline-flex shrink-0',className)}>
    <Portrait size={size} small={size === 24 ? false : undefined} base={base} look={look??presets[base]} mood={mood}/>
  </span>
}

export function PmUnreadDot() {
  return (
    <span className="ms-auto size-2 shrink-0 rounded-full bg-info">
      <span className="sr-only">有未读消息</span>
    </span>
  )
}

export function MemberAvatar({ bot, size, label, completed, quotaLimited }: {
  bot: Bot
  size: number
  label?: string
  completed?: boolean
  quotaLimited?: boolean
}) {
  return <BotAvatar bot={bot} role={bot.role} mood={memberAvatarMood(bot, completed, quotaLimited)} size={size} label={label}/>
}

export function InboxAvatar({size}:{size:number}){
  return <BotAvatar role="inbox" size={size}/>
}
/** Group icon: fixed square, never stretched by its parent. Defaults to a 2×2 grid of the first four members; set `showAll` to render every member without clipping. */
export function TeamAvatar({ team, size = 30, showAll = false }: { team: Bot[]; size?: number; showAll?: boolean }) {
  if (!showAll) {
    const cell = team.length === 1 ? size : (size - 2) / 2
    return (
      <span className={cn('inline-grid flex-none self-center place-items-center content-center gap-[2px] overflow-hidden', team.length === 1 ? 'grid-cols-1' : 'grid-cols-2')}
        style={{ width: size, height: size, minWidth: size, minHeight: size }}>
        {team.slice(0, 4).map(bot => <MemberAvatar key={bot.id} bot={bot} size={cell} />)}
      </span>
    )
  }
  const count = team.length
  const cols = count <= 1 ? 1 : Math.ceil(Math.sqrt(count))
  const gap = count > 4 ? 1 : 2
  const cell = count <= 1 ? size : (size - gap * (cols - 1)) / cols
  return (
    <span className="inline-grid flex-none self-center place-items-center content-center"
      style={{
        width: size,
        height: size,
        minWidth: size,
        minHeight: size,
        gap,
        gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
      }}>
      {team.map(bot => <MemberAvatar key={bot.id} bot={bot} size={cell} />)}
    </span>
  )
}
