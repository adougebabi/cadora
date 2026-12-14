export const roles = ['PM','开发','验收','设计','运维','云端']
export const palette = [
  ['PM 暗紫','#583B73','#F3EFF7'],['开发深蓝','#283E6B','#EBF2FA'],
  ['验收墨绿','#2A5243','#EBF5F0'],['设计莓粉','#853957','#FAF0F4'],
  ['运维焦糖','#6B4732','#FAF3EB'],['云端银蓝','#4A6583','#EFF4F7'],
]
export const hairNames = ['齐肩直发','碎短发+呆毛','低双丸子','蓬松微卷发','偏分利落短发']
export const eyes = ['经典竖胶囊眼','圆润大豆眼','微瞌懒半垂眼','高光星点豆眼']
export const blush = ['蜜桃粉','珊瑚橘','樱花粉','元气红晕']
export const cheeks = ['#FAB5B2','#FF9778','#F9B4C7','#FF8889']
export const items = ['迷你皇冠','半框眼镜','头戴耳机','斜戴贝雷帽','额头护目镜','盾牌发夹','双色星芒发卡','星星扳手发卡']
export const presets = roles.map((_,color)=>({color,hair:[0,1,2,3,4,1][color],eye:[0,1,0,3,2,1][color],item:[0,2,5,3,7,4][color]}))
export type Look = typeof presets[number]
export const states = ['空闲','工作','待决策','受限','完成','休眠']

