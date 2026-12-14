import type { StyleKey, Vec3 } from '../core/types';

export const BUILDING_TYPES = ['Mixed-use','Single-story shop','Townhouse','Corner building','Apartment','Office','Hotel','Warehouse','Detached house','Market hall'] as const;
export const BUSINESS_TYPES = ['None','Coffee shop','Ramen shop','Sushi bar','Izakaya','Bakery','Patisserie','Convenience store','Market','Restaurant','Deli','Bookstore','Clothing store','Pharmacy','Pub'] as const;
export type BuildingType = typeof BUILDING_TYPES[number];
export type BusinessType = typeof BUSINESS_TYPES[number];
export type RoofType = 'Regional' | 'Flat' | 'Gabled';
export const GROUND_FLOORS = ['Default','Commercial storefront','Multiple storefronts','Lobby and storefront','Parking','Vacant'] as const;
export type GroundFloor = typeof GROUND_FLOORS[number];
export function defaultTenant(type:BuildingType):BusinessType {
  if(type==='Market hall') return 'Market';
  return ['Mixed-use','Single-story shop','Corner building'].includes(type)?'Coffee shop':'None';
}
export function usesTenant(type:BuildingType, mode:GroundFloor) {
  return mode==='Default' ? defaultTenant(type)!=='None' :
    mode==='Commercial storefront'||mode==='Lobby and storefront'||mode==='Multiple storefronts';
}
export function minFrontage(type:BuildingType,mode:GroundFloor){
  const hotel=type==='Hotel';
  // The corner footprint reserves at least half the lot for the main street frontage.
  if(type==='Corner building'&&(mode==='Lobby and storefront'||mode==='Multiple storefronts'))return 16;
  if(type==='Corner building'&&(mode==='Parking'||mode==='Vacant'))return 8;
  if(mode==='Multiple storefronts')return hotel?12:8;
  if(mode==='Lobby and storefront'||(hotel&&mode!=='Default'))return 8;
  return 4;
}
export type BayKind='lobby'|'shop'|'second'|'extra'|'parking'|'vacant'|'plain';
export interface FrontageBay {
  kind: BayKind;
  width: number;
  business?: BusinessType;
  shutterClosed?: boolean;
}
const MULTI_SHOP_POOL: BusinessType[] = [
  'Bakery',
  'Bookstore',
  'Restaurant',
  'Convenience store',
  'Pharmacy',
  'Clothing store',
  'Coffee shop',
  'Deli',
  'Patisserie',
];
export function frontagePlan(s:BuildingSpec,width:number):FrontageBay[]{
  const mode=s.groundFloor??'Default';
  const hotel=s.type==='Hotel';
  const extra=mode==='Parking'||mode==='Vacant';
  const split=mode==='Lobby and storefront'||(hotel&&(extra||s.business!=='None'));
  const multiple=mode==='Multiple storefronts';
  if(width<(split?4:0)+(multiple?8:4))return [{kind:hotel?'lobby':'plain',width}];
  const lobby=split?Math.min(width-(multiple?8:4),Math.max(4,width*.46)):0;
  const result:FrontageBay[]=[];
  if(split)result.push({kind:'lobby',width:lobby});
  const remaining=width-lobby;
  if(multiple){
    // Wide non-hotel frontages (>=12.5m remaining) split naturally into 3–5 distinct neighborhood shops!
    const count = remaining >= 12.5 ? Math.min(5, Math.max(3, Math.floor(remaining / 4.0))) : 2;
    const bayW = remaining / count;
    const rng = seeded(s.seed ^ 0x51a7b3);
    result.push({kind:'shop',width:bayW,business:s.business});
    result.push({kind:'second',width:bayW,business:s.secondBusiness??'Bakery'});
    for(let i=2;i<count;i++){
      const pick = MULTI_SHOP_POOL[Math.floor(rng()*MULTI_SHOP_POOL.length)];
      result.push({kind:'extra',width:bayW,business:pick,shutterClosed:rng()<0.22});
    }
  } else {
    result.push({kind:mode==='Parking'?'parking':mode==='Vacant'?'vacant':s.business!=='None'?'shop':hotel?'lobby':'plain',width:remaining});
  }
  return result;
}
export const NEON_STYLES = ['Off','Regional','Paris','Tokyo','Chinatown','Western','Mumbai'] as const;
// Independent palette stream so rerolling never changes the building.
const neonPairs = [
  ['#ff176c','#21fff3'], ['#16eaff','#ff43b1'], ['#ff9800','#945aff'],
  ['#4eff92','#ff4986'], ['#b367ff','#fbff43'], ['#ff3921','#98ff3c'],
  ['#fff228','#168aff'], ['#317aff','#ff9335']
] as const;
export function neonPair(s:BuildingSpec){
  if(!s.randomNeon || !s.neon || s.neon==='Off')return undefined;
  const start=Math.floor(seeded(s.seed ^ 0x7a5066)()*neonPairs.length);
  const roll=Number.isSafeInteger(s.neonRoll)?Math.abs(s.neonRoll!):0;
  return neonPairs[(start+roll*5)%neonPairs.length];
}
export function resolveNeon(style:StyleKey,neon:BuildingSpec['neon']){
  if(neon!=='Regional')return neon??'Off';
  if(style==='style-a')return 'Paris';
  if(style==='style-c')return 'Tokyo';
  if(style==='style-f')return 'Mumbai';
  if(style==='style-g')return 'Chinatown';
  return 'Western';
}

// Keep vertical legends short enough to read from street level.
type Legends = [string,string,string,string,string]; // Paris, Western, Tokyo, Chinatown, Mumbai
const buildingNames:Record<BuildingType,Legends>={
  Hotel:['HÔTEL','HOTEL','ホテル','大酒店','हॉटेल'],
  Apartment:['RÉSIDENCE','APTS','マンション','幸福公寓','निवास'],
  Office:['BUREAUX','OFFICE','オフィス','商務樓','कार्यालय'],
  Warehouse:['DÉPÔT','DEPOT','倉庫','倉庫','गोदाम'],
  'Market hall':['HALLES','MARKET','市場','農貿市場','बाजार'],
  'Detached house':['VILLA','VILLA','邸','別苑','बंगला'],
  Townhouse:['RÉSIDENCE','RESIDENCES','邸','雅居','चाळ'],
  'Mixed-use':['GALERIE','PLAZA','複合ビル','幸福公寓','आर्केड'],
  'Corner building':['ANGLE','CORNER','角ビル','街角商廈','चौक'],
  'Single-story shop':['BOUTIQUE','SHOP','商店','商店','दुकान']
};
const tenantNames:Record<Exclude<BusinessType,'None'>,Legends>={
  'Coffee shop':['CAFÉ','COFFEE','喫茶店','咖啡茶座','इराणी चहा'],
  'Ramen shop':['RAMEN','RAMEN','ラーメン','蘭州拉麵','नूडल्स'],
  'Sushi bar':['SUSHI','SUSHI','寿司','壽司料理','सुशी'],
  Izakaya:['IZAKAYA','IZAKAYA','居酒屋','燒烤小館','तंदूर'],
  Bakery:['FOURNIL','BAKERY','パン屋','手工烘焙','बेकरी'],
  Patisserie:['GÂTEAUX','CAKES','洋菓子','港式甜品','मिठाई'],
  'Convenience store':['ÉPICERIE','MART','コンビニ','便民超市','किराणा'],
  Market:['MARCHÉ','MARKET','市場','生鮮市場','बाजार'],
  Restaurant:['RESTAURANT','RESTAURANT','食堂','快餐小炒','दरबार'],
  Deli:['TRAITEUR','DELI','惣菜','滷味熟食','चाट'],
  Bookstore:['LIVRES','BOOKS','書店','新華書店','पुस्तके'],
  'Clothing store':['BOUTIQUE','APPAREL','洋服店','服裝百貨','वस्त्रालय'],
  Pharmacy:['PHARMACIE','PHARMACY','薬局','大藥房','औषधालय'],
  Pub:['BAR','PUB','パブ','精釀酒館','जिमखाना']
};
export const NEON_TEXT = ['Auto','Name','Business type','Name + type'] as const;
export function neonText(s:BuildingSpec,style:StyleKey){
  const design=resolveNeon(style,s.neon);
  const index=design==='Paris'?0:design==='Western'?1:design==='Tokyo'?2:design==='Chinatown'?3:4;
  const tenant=s.business!=='None';
  const labels=s.business==='None'?buildingNames[s.type]:tenantNames[s.business];
  const residential=!tenant&&['Detached house','Townhouse','Apartment'].includes(s.type);
  const pick=Math.floor(seeded(s.seed)()*4);
  const localNames=[
    ['BELLEVUE','LES LILAS','RIVOLI','MONCEAU'],
    ['THE ELLIS','ASHFORD','WAVERLY','THE ROWAN'],
    ['葵','さくら','森','花'],
    ['金華','永安','明月','龍門'],
    ['आनंद','सागर','कमल','शांती']
  ];
  const fallback=!tenant&&s.type==='Hotel'?['LUNE','MERCER','アオイ','青葉','सागर'][index]:
    residential||index>=2?localNames[index][pick]:signIdentity(s,index===0?'style-a':resolveNeon(style,'Regional')==='Western'?style:'style-b').name;
  const clean=(v?:string)=>v?.trim().replace(/\s+/g,' ').toUpperCase();
  const name=clean(s.neonName)||fallback;
  const label=clean(s.neonType)||labels[index];
  const auto=clean(s.neonName)?(clean(s.neonType)?'Name + type':'Name'):
    clean(s.neonType)?'Business type':residential?'Name':NEON_TEXT[1+Math.floor(seeded(s.seed^0x712a)()*3)];
  const mode=!s.neonText||s.neonText==='Auto'?auto:s.neonText;
  const parts=mode==='Name'?[name]:mode==='Business type'?[label]:[name,label];
  return {fallback,defaultLabel:labels[index],parts:design==='Off'?[]:parts};
}
export function neonLegend(s:BuildingSpec,style:StyleKey){
  return neonText(s,style).parts.join(' ');
}
export interface BuildingSpec {
  neon?: typeof NEON_STYLES[number];
  neonHeight?: number;
  neonText?: typeof NEON_TEXT[number];
  neonName?: string;
  neonType?: string;
  randomNeon?: boolean;
  neonRoll?: number;
  groundFloor?: GroundFloor;
  secondBusiness?: BusinessType;
  type: BuildingType;
  business: BusinessType;
  seed: number;
  floors: number;
  width: number;
  depth: number;
  roof: RoofType;
  weathering: number;
  signage?: boolean;
}
export const DEFAULT_SPEC: BuildingSpec = {type:'Mixed-use', groundFloor:'Default', business:'Coffee shop',seed:48291,floors:3,width:8,depth:9,roof:'Regional',weathering:25};
export const isSingleStory = (t:BuildingType) => ['Single-story shop','Warehouse','Market hall'].includes(t);
export const isRetail = (b:BusinessType) => ['Market','Convenience store','Pharmacy','Bookstore','Clothing store','Deli','Bakery','Patisserie'].includes(b);
export const hasSeating = (b:BusinessType) => ['Coffee shop','Restaurant','Pub','Izakaya','Ramen shop','Sushi bar'].includes(b);
export function seeded(seed:number) {
  let x = seed >>> 0;
  return () => { x = (x + 0x6D2B79F5) | 0; let t = Math.imul(x ^ (x >>> 15), x | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function normalizeSpec(s:BuildingSpec):BuildingSpec {
  const num=(n:number,min:number,max:number)=>Math.max(min,Math.min(max,Number.isFinite(n)?n:min));
  // Older saved specifications used business alone to describe the ground floor.
  const mode=s.groundFloor??(s.business==='None'?'Default':'Commercial storefront');
  const business=s.groundFloor===undefined?s.business:usesTenant(s.type,mode)?
    (s.business==='None'?(defaultTenant(s.type)==='None'?'Coffee shop':defaultTenant(s.type)):s.business):'None';
  const secondBusiness=mode==='Multiple storefronts'?(s.secondBusiness&&s.secondBusiness!=='None'?s.secondBusiness:'Bakery'):undefined;
  return {...s,neonHeight:num(s.neonHeight??6,2,10),groundFloor:mode,business,secondBusiness,seed:Math.floor(num(s.seed,0,2147483647)), floors:isSingleStory(s.type)?1:Math.round(num(s.floors,1,12)),width:num(s.width,minFrontage(s.type,mode),24),depth:num(s.depth,4,24),weathering:num(s.weathering,0,100)};
}
export function massingForSpec(input:BuildingSpec, groundH = 3.8, floorH = 3.4):{min:Vec3;max:Vec3}[] {
  const s=normalizeSpec(input), r=seeded(s.seed), w=s.width,d=s.depth,h=groundH+(s.floors-1)*floorH;
  const boxes:{min:Vec3;max:Vec3}[]=[];
  const add=(min:Vec3,max:Vec3)=>boxes.push({min,max});
  if(s.type==='Corner building' && w>=7 && d>=7) {
    const split=-w*.5+w*(.5+r()*.15), cut=d*.5-d*(.24+r()*.16);
    add([-w/2,0,-d/2],[split,h,d/2]); add([split,0,-d/2],[w/2,h,cut]);
  } else if (s.floors>=3 && ['Mixed-use','Apartment','Hotel','Office'].includes(s.type) && r()>.34 && w>=6 && d>=6) {
    const base=groundH+floorH*(s.floors-2), inset=Math.min(1.6,w*.13,d*.13)*(.65+r()*.35);
    add([-w/2,0,-d/2],[w/2,base,d/2]);add([-w/2+inset,base,-d/2+inset],[w/2-inset,h,d/2-inset]);
  } else { add([-w/2,0,-d/2],[w/2,h,d/2]); }
  return boxes;
}
export function randomSpec(s:BuildingSpec,seed:number):BuildingSpec {
  const r=seeded(seed), broad=['Warehouse','Market hall','Office','Hotel','Apartment'].includes(s.type);
  return normalizeSpec({...s,seed,width:Math.round((broad?10+r()*12:5+r()*8)*2)/2,depth:Math.round((broad?10+r()*13:6+r()*8)*2)/2,floors:isSingleStory(s.type)?1:1+Math.floor(r()*(broad?7:4)),weathering:Math.round(r()*65)});
}
// Columns: Paris, US (SoHo/Midtown/California), Tokyo, Mumbai, Chinese, Italy, Cyberpunk
const LABELS:Record<BusinessType,[string,string,string,string,string,string,string]> = {
  'None':['','','','','','',''],
  'Coffee shop':['CAFÉ','COFFEE','喫茶 / COFFEE','इराणी कॅफे · CHAI','茶叶 · TEA HOUSE','CAFFÈ · BAR','半月茶室 · TEA'],
  'Ramen shop':['RAMEN','RAMEN','ラーメン','नूडल हाऊस','面馆 · NOODLES','OSTERIA','NEO RAMEN · 拉麵'],
  'Sushi bar':['SUSHI','SUSHI BAR','寿司','सुशी बार','寿司料理','CRUDO BAR','KAI SUSHI · 壽司'],
  'Izakaya':['IZAKAYA','IZAKAYA','居酒屋','तंदूर ढाबा','深夜烧烤','ENOTECA','SUBLANE · 居酒屋'],
  'Bakery':['BOULANGERIE','BAKERY','パン屋','बेकरी व चहा','烘焙面包','FORNO · PANE','SYNTH BAKE'],
  'Patisserie':['PÂTISSERIE','PATISSERIE','洋菓子','मिठाई घर · SWEETS','甜品工坊','PASTICCERIA','ECHO HI-FI · 音樂'],
  'Convenience store':['ÉPICERIE EXPRESS','QUICK MART','コンビニ','किराणा स्टोअर','便民超市','ALIMENTARI','DRIP // 07'],
  'Market':['MARCHÉ','MARKET','市場','बाजार · BAZAAR','生鲜超市','MERCATO','XCHANGI QUAY'],
  'Restaurant':['RESTAURANT','RESTAURANT','食堂','दरबार भोजनालय','快餐 · DINING','TRATTORIA','TIDE · NOODLE'],
  'Deli':['TRAITEUR','DELI','惣菜','चाट भांडार','熟食卤味','SALUMERIA','NIGHT DELI'],
  'Bookstore':['LIBRAIRIE','BOOKS','書店','पुस्तक भांडार','书店 · BOOKS','LIBRERIA','DATA ARCHIVE'],
  'Clothing store':['BOUTIQUE','APPAREL','衣料品','वस्त्र व साडी भांडार','服饰专卖','SARTORIA','CYBER WEAR'],
  'Pharmacy':['PHARMACIE','PHARMACY','薬局','औषधालय · CHEMIST','大药房 · RX','FARMACIA','BIO-MED · 藥房'],
  'Pub':['BRASSERIE','PUB','パブ','जिमखाना बार','手机维修 · TECH','BIRRERIA','ECHO HI-FI · 酒館'],
};
export function businessLabel(b:BusinessType,style:StyleKey){
  return LABELS[b][style==='style-a'?0:style==='style-c'?2:style==='style-f'?3:style==='style-g'?4:style==='style-h'?5:style==='style-i'?6:1];
}
export function signIdentity(spec:BuildingSpec,style:StyleKey) {
  const names =
    style==='style-a' ? ['MAISON LUNE','BELLEVUE','LE JARDIN','RUE BLEUE'] :
    style==='style-b' ? ['MERCER','MAPLE','ORCHARD','WEST END'] :
    style==='style-c' ? ['AOI','SAKURA','MORI','HANA'] :
    style==='style-d' ? ['LEXINGTON','MADISON','VANDERBILT','BRYANT'] :
    style==='style-e' ? ['LAUREL','PALM COURT','SOLANA','SUNSET'] :
    style==='style-f' ? ['काला घोडा','कोलाबा','मरीन ड्राईव्ह','मुंबई बाजार'] :
    style==='style-g' ? ['茶叶','快餐','手机维修','幸福百货'] :
    style==='style-i' ? ['ECHO HI-FI','SUBLANE','TIDE HOTEL','XCHANGI QUAY','半月茶室','回聲音樂','DRIP // 07','ZAZI'] :
                        ['DA MARCO','TRASTEVERE','VIA ROMA','BELLA VITA'];
  const r=seeded(spec.seed);
  const baseColor =
    style==='style-a' ? '#25493b' :
    style==='style-b' ? '#343b45' :
    style==='style-c' ? '#283d5d' :
    style==='style-d' ? '#222a38' :
    style==='style-e' ? '#964b30' :
    style==='style-f' ? '#1f5656' :
    style==='style-g' ? '#22416b' :
    style==='style-i' ? '#101824' :
                        '#6c2422';
  return {name:names[Math.floor(r()*names.length)],label:businessLabel(spec.business,style),color:style==='style-i'?'#101824':spec.business==='Convenience store'?'#17755a':spec.business==='Ramen shop'?'#9b3027':spec.business==='Sushi bar'?'#273955':spec.business==='Patisserie'?'#775665':spec.business==='Pharmacy'?'#287653':style==='style-g'&&spec.business==='Pub'?'#2e333c':style==='style-g'&&spec.business==='Restaurant'?'#383330':baseColor};
}
