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
export type BayKind='lobby'|'shop'|'second'|'parking'|'vacant'|'plain';
export function frontagePlan(s:BuildingSpec,width:number):{kind:BayKind;width:number}[]{
  const mode=s.groundFloor??'Default';
  const hotel=s.type==='Hotel';
  const extra=mode==='Parking'||mode==='Vacant';
  const split=mode==='Lobby and storefront'||(hotel&&(extra||s.business!=='None'));
  const multiple=mode==='Multiple storefronts';
  if(width<(split?4:0)+(multiple?8:4))return [{kind:hotel?'lobby':'plain',width}];
  const lobby=split?Math.min(width-(multiple?8:4),Math.max(4,width*.46)):0;
  const result:{kind:BayKind;width:number}[]=[];
  if(split)result.push({kind:'lobby',width:lobby});
  const remaining=width-lobby;
  if(multiple)result.push({kind:'shop',width:remaining/2},{kind:'second',width:remaining/2});
  else result.push({kind:mode==='Parking'?'parking':mode==='Vacant'?'vacant':s.business!=='None'?'shop':hotel?'lobby':'plain',width:remaining});
  return result;
}
export const NEON_STYLES = ['Off','Regional','Paris','Tokyo','Chinatown','Western'] as const;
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
  return style==='style-a'?'Paris':style==='style-b'?'Western':'Tokyo';
}

// Keep vertical legends short enough to read from street level.
type Legends = [string,string,string,string]; // Paris, SoHo, Tokyo, Chinatown
const buildingNames:Record<BuildingType,Legends>={
  Hotel:['HÔTEL','HOTEL','ホテル','大酒店'],
  Apartment:['RÉSIDENCE','APTS','マンション','公寓'],
  Office:['BUREAUX','OFFICE','オフィス','商務樓'],
  Warehouse:['DÉPÔT','DEPOT','倉庫','倉庫'],
  'Market hall':['HALLES','MARKET','市場','市場'],
  'Detached house':['VILLA','VILLA','邸','別苑'],
  Townhouse:['RÉSIDENCE','RESIDENCES','邸','雅居'],
  'Mixed-use':['GALERIE','PLAZA','複合ビル','商住樓'],
  'Corner building':['ANGLE','CORNER','角ビル','街角'],
  'Single-story shop':['BOUTIQUE','SHOP','商店','商店']
};
const tenantNames:Record<Exclude<BusinessType,'None'>,Legends>={
  'Coffee shop':['CAFÉ','COFFEE','喫茶店','咖啡店'],
  'Ramen shop':['RAMEN','RAMEN','ラーメン','日式拉麵'],
  'Sushi bar':['SUSHI','SUSHI','寿司','壽司'],
  Izakaya:['IZAKAYA','IZAKAYA','居酒屋','居酒屋'],
  Bakery:['FOURNIL','BAKERY','パン屋','麵包店'],
  Patisserie:['GÂTEAUX','CAKES','洋菓子','甜品店'],
  'Convenience store':['ÉPICERIE','MART','コンビニ','便利店'],
  Market:['MARCHÉ','MARKET','市場','市場'],
  Restaurant:['RESTAURANT','RESTAURANT','食堂','餐廳'],
  Deli:['TRAITEUR','DELI','惣菜','熟食店'],
  Bookstore:['LIVRES','BOOKS','書店','書店'],
  'Clothing store':['BOUTIQUE','APPAREL','洋服店','服飾店'],
  Pharmacy:['PHARMACIE','PHARMACY','薬局','藥房'],
  Pub:['BAR','PUB','パブ','酒吧']
};
export const NEON_TEXT = ['Auto','Name','Business type','Name + type'] as const;
export function neonText(s:BuildingSpec,style:StyleKey){
  const design=resolveNeon(style,s.neon);
  const index=design==='Paris'?0:design==='Western'?1:design==='Tokyo'?2:3;
  const tenant=s.business!=='None';
  const labels=s.business==='None'?buildingNames[s.type]:tenantNames[s.business];
  const residential=!tenant&&['Detached house','Townhouse','Apartment'].includes(s.type);
  const pick=Math.floor(seeded(s.seed)()*4);
  const localNames=[
    ['BELLEVUE','LES LILAS','RIVOLI','MONCEAU'],
    ['THE ELLIS','ASHFORD','WAVERLY','THE ROWAN'],
    ['葵','さくら','森','花'],
    ['金華','永安','明月','龍門']
  ];
  const fallback=!tenant&&s.type==='Hotel'?['LUNE','MERCER','アオイ','青葉'][index]:
    residential||index>=2?localNames[index][pick]:signIdentity(s,index===0?'style-a':'style-b').name;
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
export function massingForSpec(input:BuildingSpec):{min:Vec3;max:Vec3}[] {
  const s=normalizeSpec(input), r=seeded(s.seed), w=s.width,d=s.depth,h=3.8+(s.floors-1)*3.4;
  const boxes:{min:Vec3;max:Vec3}[]=[];
  const add=(min:Vec3,max:Vec3)=>boxes.push({min,max});
  if(s.type==='Corner building' && w>=7 && d>=7) {
    const split=-w*.5+w*(.5+r()*.15), cut=d*.5-d*(.24+r()*.16);
    add([-w/2,0,-d/2],[split,h,d/2]); add([split,0,-d/2],[w/2,h,cut]);
  } else if (s.floors>=3 && ['Mixed-use','Apartment','Hotel','Office'].includes(s.type) && r()>.34 && w>=6 && d>=6) {
    const base=3.8+3.4*(s.floors-2), inset=Math.min(1.6,w*.13,d*.13)*(.65+r()*.35);
    add([-w/2,0,-d/2],[w/2,base,d/2]);add([-w/2+inset,base,-d/2+inset],[w/2-inset,h,d/2-inset]);
  } else { add([-w/2,0,-d/2],[w/2,h,d/2]); }
  return boxes;
}
export function randomSpec(s:BuildingSpec,seed:number):BuildingSpec {
  const r=seeded(seed), broad=['Warehouse','Market hall','Office','Hotel','Apartment'].includes(s.type);
  return normalizeSpec({...s,seed,width:Math.round((broad?10+r()*12:5+r()*8)*2)/2,depth:Math.round((broad?10+r()*13:6+r()*8)*2)/2,floors:isSingleStory(s.type)?1:1+Math.floor(r()*(broad?7:4)),weathering:Math.round(r()*65)});
}
const LABELS:Record<BusinessType,[string,string,string]> = {
  'None':['','',''], 'Coffee shop':['CAFÉ','COFFEE','喫茶 / COFFEE'],
  'Ramen shop':['RAMEN','RAMEN','ラーメン'], 'Sushi bar':['SUSHI','SUSHI BAR','寿司'],
  'Izakaya':['IZAKAYA','IZAKAYA','居酒屋'], 'Bakery':['BOULANGERIE','BAKERY','パン屋'],
  'Patisserie':['PÂTISSERIE','PATISSERIE','洋菓子'], 'Convenience store':['ÉPICERIE EXPRESS','QUICK MART','コンビニ'],
  'Market':['MARCHÉ','MARKET','市場'], 'Restaurant':['RESTAURANT','RESTAURANT','食堂'],
  'Deli':['TRAITEUR','DELI','惣菜'], 'Bookstore':['LIBRAIRIE','BOOKS','書店'],
  'Clothing store':['BOUTIQUE','APPAREL','衣料品'], 'Pharmacy':['PHARMACIE','PHARMACY','薬局'], 'Pub':['BRASSERIE','PUB','パブ']
};
export function businessLabel(b:BusinessType,style:StyleKey){return LABELS[b][style==='style-a'?0:style==='style-b'?1:2];}
export function signIdentity(spec:BuildingSpec,style:StyleKey) {
  const names=style==='style-a'?['MAISON LUNE','BELLEVUE','LE JARDIN','RUE BLEUE']:style==='style-b'?['MERCER','MAPLE','ORCHARD','WEST END']:['AOI','SAKURA','MORI','HANA'];
  const r=seeded(spec.seed);
  return {name:names[Math.floor(r()*names.length)],label:businessLabel(spec.business,style),color:spec.business==='Convenience store'?'#17755a':spec.business==='Ramen shop'?'#9b3027':spec.business==='Sushi bar'?'#273955':spec.business==='Patisserie'?'#775665':spec.business==='Pharmacy'?'#287653':style==='style-a'?'#25493b':style==='style-b'?'#343b45':'#283d5d'};
}
