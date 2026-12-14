import { useId } from 'react'

import { palette, cheeks, type Look } from './portrait-options'

// Paired silhouettes share the same temple anchors. All coordinates use a 160-unit canvas.
const back = [
  'M80 21C7 21 21 102 15 119Q14 133 24 140L23 129Q27 144 54 146L48 130H112L106 146Q132 144 137 129L136 140Q147 132 145 119C139 102 153 21 80 21Z',
  'M80 24Q26 14 19 79Q12 102 36 133L39 125L51 142L55 122H105L109 142L120 125L124 133Q151 100 140 71Q130 15 80 24Z',
  'M80 21C4 21 15 111 37 121L123 121C145 111 156 21 80 21Z',
  'M80 23C30 9 28 62 13 83Q0 96 15 108Q22 116 9 118Q11 128 26 126Q19 142 37 139L33 145Q47 151 58 136H103Q117 150 127 145L123 139Q141 142 134 126Q149 128 151 118Q138 116 145 108Q160 96 147 83C132 62 130 9 80 23Z',
  'M53 32C18 28 4 94 38 119H122C166 65 112 -4 53 32Z',
]
const bangs = [
  'M80 21C18 17 10 111 34 141Q26 109 37 66L37 81L48 79L51 61L53 79H62L63 55Q64 70 70 79H91L94 62L96 79H105L108 59L112 79L123 80L124 66Q133 110 126 141C150 111 142 17 80 21Z',
  'M74 26Q72 19 52 17Q70 10 82 23C138 15 132 75 151 83Q141 86 133 80L127 109Q124 86 97 60L103 82L85 69L92 86Q74 80 68 63L70 78Q60 73 57 58Q32 88 34 108L25 81Q17 89 9 86C26 71 16 31 74 26Z',
  'M80 21C28 16 5 84 45 142Q31 110 43 78Q56 72 61 54Q60 70 68 79L69 68L73 79H95L97 58Q102 74 117 80Q128 109 115 142C155 84 132 16 80 21Z',
  'M80 23C38 11 28 53 25 77C14 104 44 113 33 131Q46 125 38 107Q30 96 40 81Q55 73 58 55Q58 75 73 79L69 64Q76 80 93 79L89 62Q98 79 119 82C134 98 108 116 127 133C116 110 148 111 135 75C130 40 109 13 80 23Z',
  'M53 32C70 5 128 20 138 61L148 73L132 70L137 81Q117 83 100 65L113 81Q88 79 72 54Q62 41 52 56Q32 59 35 104L24 79L13 83C27 66 21 36 53 32Z',
]
const star = 'M0 -13L4 -4L14 0L4 4L0 13L-4 4L-14 0L-4 -4Z'
function Accessory({item}:{item:number}) {
  switch (item) {
    case 0: return <g transform="translate(77 25) rotate(-11)" stroke="#88551f" fill="#ffd26e">
      <path d="M-26 -9L-12 0L0 -17L12 0L26 -9L21 14Q0 20 -21 14Z"/>
      <path d="M-20 9Q0 15 20 9" fill="none"/>{[-26,0,26].map(x=><circle key={x} cx={x} cy={x?-9:-17} r="3"/>)}
      <path fill="#fff4bd" stroke="none" d="M-12 2L0 -14L8 -2L3 11L-10 10Z"/>
    </g>
    case 1: return <g fill="none" stroke="#36415a">{[59,101].map(x=><g key={x} transform={`translate(${x} 96)`}><path d="M-18 -6Q-19 14 -10 14Q18 19 18 -6" strokeWidth="1.5"/><path d="M-18 -3V-8Q0 -14 18 -8V-3" strokeWidth="4"/></g>)}<path d="M77 92Q80 89 83 92"/></g>
    case 2: return <g fill="#53627f"><path d="M13 95C-2 -17 162 -17 147 95" fill="none" strokeWidth="8"/><path d="M13 95C-2 -17 162 -17 147 95" fill="none" stroke="#9caec9" strokeWidth="4"/>
      <path d="M145 99Q149 133 110 129" fill="none"/><rect x="99" y="125" width="16" height="8" rx="4"/>
      {[0,1].map(i=><g key={i} transform={i?'translate(160) scale(-1 1)':''}><rect x="4" y="77" width="20" height="34" rx="10" fill="#c2d0e4"/><rect x="12" y="74" width="14" height="40" rx="6"/></g>)}</g>
    case 3: return <g transform="rotate(14 80 41)" stroke="#74503e" fill="#ebd1b4"><path d="M78 21Q74 6 87 7L85 20M31 50V59Q82 43 138 57V44"/><path d="M29 52C-16 25 106 -23 149 35Q161 56 137 53Q85 36 29 52Z"/><path d="M31 34Q64 2 106 19Q63 16 31 34" fill="#fff1d9" stroke="none"/><path d="M86 38L125 50"/></g>
    case 4: return <g transform="translate(80 50)" fill="#b7c7dc"><path d="M-60 -5H60V7H-60Z"/><path d="M-45 -10C-44 -22 44 -22 45 -10Q50 17 31 18C8 23 10 7 0 7S-8 23 -31 18Q-50 17 -45 -10Z"/><path fill="#e0f6ff" d="M-39 -6Q-39 -14 39 -9Q46 18 20 12Q0 -8 -20 12Q-44 17 -39 -6Z"/><path d="M-20 -8L-32 9M22 -7L13 5" stroke="white" strokeWidth="5"/></g>
    case 5: return <g transform="translate(117 63) rotate(14)" stroke="#264c40"><ellipse rx="22" ry="5" fill="#9bc6a6"/><path d="M-2 -15Q7 -10 18 -11Q20 9 8 16Q-4 11 -2 -15Z" fill="#89c29b"/><path d="M8 -10V12L15 -7Z" fill="#508969" stroke="none"/></g>
    case 6: return <g transform="translate(117 61) rotate(12)" stroke="#906b99"><path d={star} fill="#fff0ab"/><path d={star} fill="#ffb4bb" transform="translate(14 -14) scale(.65)"/><path d={star} fill="#a5e7ff" transform="translate(16 7) scale(.5)"/></g>
    case 7: return <g transform="translate(116 59)"><path d="M-14 0H19M-14 6H16" stroke="#c1ccdf" strokeWidth="4"/><path fill="#ffd47b" stroke="#855724" d="M-9 -13L-4 -5L6 -4L-1 3L1 13L-9 9L-19 13L-17 3L-24 -4L-14 -5Z"/><path fill="#c4cede" d="M11 -4Q8 -15 20 -15L16 -9L21 -6L25 -12Q30 -2 18 0L5 17Q0 20 0 14Z"/></g>
  }
}

export function Portrait({look,size,hidden=[],only,mood=0,motion=false,detail=false}:{
  look:Look;size:number;hidden?:number[];only?:number;mood?:number;motion?:boolean;detail?:boolean
}) {
  const id=useId()
  const {hair,color,eye,item}=look
  const [,main,bg]=palette[color]
  const show=(n:number)=>only?only===n:!hidden.includes(n)
  const small=size<=20
  const paint='url(#'+id+')'
  const animate=motion && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  return <svg aria-hidden="true" width={size} height={size} viewBox={detail?'31 72 98 56':size===16?'29 51 98 98':'0 0 160 160'} stroke="#30253c" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round">
    <defs>
      <linearGradient id={id} x2="0" y2="1">
        <stop stopColor={main}/><stop offset=".46" stopColor={main}/><stop offset="1" stopColor="#20192e"/>
      </linearGradient>
      <radialGradient id={id+'b'}><stop stopColor={cheeks[eye]}/><stop offset="1" stopColor={cheeks[eye]} stopOpacity="0"/></radialGradient>
    </defs>
    {show(1)&&size!==16&&<circle cx="80" cy="80" r="79" fill={bg} stroke="none"/>}
    <g transform={detail?'': 'rotate(6 80 92)'}>
      {animate&&<animateTransform attributeName="transform" type="translate" additive="sum" values={['0 0;0 -2;0 0','0 0;0 5;0 0','0 0;4 -3;0 0','0 0;-4 0;4 0;0 0;0 0','0 0;0 -8;0 0;0 -3;0 0','0 0;0 4;0 0'][mood]} dur={[4,.7,1.7,1,1.4,3][mood]+'s'} repeatCount="indefinite"/>}
      {size!==16&&show(2)&&<g fill={paint}>
        {hair===2&&[0,1].map(i=><g key={i} transform={i?'translate(160) scale(-1 1)':''}>
          <circle cx="28" cy="46" r="22"/><path d="M12 33Q37 32 35 64M19 27Q41 30 43 54M24 63Q13 79 4 71Q16 73 16 64" strokeWidth="1.5"/>
        </g>)}
        <path d={back[hair]}/>
      </g>}
      {size!==16&&show(3)&&<g fill="#ffede3">
        <ellipse cx="32" cy="99" rx="9" ry="12"/><ellipse cx="128" cy="99" rx="9" ry="12"/>
        <path d="M80 45C47 45 28 63 27 94C27 100 26 102 26 108C26 129 50 139 80 139S134 129 134 108C134 102 133 100 133 94C132 63 113 45 80 45Z"/>
      </g>}
      {show(4)&&[1,-1].map(side=><g key={side} transform={`translate(${80-side*(small?24:21)} 94) scale(${side} 1)`} stroke="none" fill="#30253c">
        <ellipse cx={small?-12:-10} cy={small?17:14} rx={small?10:eye===3?15:8} ry={small?8:eye===3?10:4.6} fill={eye===3&&!small?'url(#'+id+'b)':cheeks[eye]}/>
        {motion&&(mood===5||mood===4)?<path d={mood===5?'M-6 0Q0 5 6 0':'M-6 1Q0 -7 6 1'} stroke="#30253c" strokeWidth="3"/>:
          small&&eye===2?<path d="M-10 -4L10 -6V0Q0 14 -10 0Z"/>:
          small&&eye===1?<circle r="9"/>:
          small&&eye===3?<><ellipse rx="9" ry="13"/><circle cx="-2" cy="-5" r="3.5" fill="white"/></>:
          small||eye===0?<rect x={small?-7:-3.8} y={small?-12:-9} width={small?14:7.6} height={small?24:18} rx={small?7:4}/>:
          eye===2?<><path d="M-6 -4Q-6 9 1 7Q7 7 6 -5"/><path d="M-9 -3L8 -5" stroke="#30253c" strokeWidth="3"/></>:
          <><ellipse rx="7" ry={eye===3?10:8}/><circle cx="-2" cy="-3" r="2.3" fill="white"/>{eye===3&&<><path d="M0 4L3 1L5 4L3 6Z" fill="#fff"/><path d="M-5 -4Q-10 -6 -10 -10L-4 -7"/></>}</>}
      </g>)}
      {size!==16&&show(5)&&<g fill={paint}>
        <path d={bangs[hair]}/>
        {!small&&<><path d="M30 57Q40 28 73 26Q48 33 41 56L39 49ZM93 27Q120 33 129 61L120 51L121 58Z" fill="white" opacity=".14" stroke="none"/>
        <path d="M39 61Q46 39 62 36M111 44Q123 58 123 72" strokeWidth="1.4" opacity=".5" fill="none"/>
        <path d="M46 50L50 43L49 50L55 47L51 54ZM77 43L80 49L76 48ZM85 46L88 51L84 50ZM110 48L114 49L115 43L120 55L114 52L113 56Z" fill="white" opacity=".29" stroke="none"/></>}
      </g>}
      {size!==16&&show(6)&&<Accessory item={item}/>}
    </g>
    {motion&&mood>0&&<g transform="translate(137 29)" stroke="white">
      <circle r="16" fill={['','#3667ad','#a46219','#b24045','#24765b','#606682'][mood]}/>
      {mood===1?<path d="M-8 0A8 8 0 1 0 0 -8" fill="none">{animate&&<animateTransform attributeName="transform" type="rotate" from="0" to="360" dur="1s" repeatCount="indefinite"/>}</path>:
        <text textAnchor="middle" y="6" fontWeight="bold" fontSize="18" fill="white" stroke="none">{['','','?','Ⅱ','✓','Z'][mood]}</text>}
    </g>}
  </svg>
}
