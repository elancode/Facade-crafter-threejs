import type { StyleKey, Vec3 } from '../core/types';

export const BUILDING_TYPES = ['Mixed-use','Single-story shop','Townhouse','Corner building','Apartment','Office','Hotel','Warehouse','Detached house','Market hall'] as const;
export const BUSINESS_TYPES = ['None','Coffee shop','Ramen shop','Sushi bar','Izakaya','Bakery','Patisserie','Convenience store','Market','Restaurant','Deli','Bookstore','Clothing store','Pharmacy','Pub'] as const;
export type BuildingType = typeof BUILDING_TYPES[number];
export type BusinessType = typeof BUSINESS_TYPES[number];
export type RoofType = 'Regional' | 'Flat' | 'Gabled';
export interface BuildingSpec {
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
export const DEFAULT_SPEC: BuildingSpec = {type:'Mixed-use', business:'Coffee shop',seed:48291,floors:3,width:8,depth:9,roof:'Regional',weathering:25};
export const isSingleStory = (t:BuildingType) => ['Single-story shop','Warehouse','Market hall'].includes(t);
export const isRetail = (b:BusinessType) => ['Market','Convenience store','Pharmacy','Bookstore','Clothing store','Deli','Bakery','Patisserie'].includes(b);
export const hasSeating = (b:BusinessType) => ['Coffee shop','Restaurant','Pub','Izakaya','Ramen shop','Sushi bar'].includes(b);
export function seeded(seed:number) {
  let x = seed >>> 0;
  return () => { x = (x + 0x6D2B79F5) | 0; let t = Math.imul(x ^ (x >>> 15), x | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function normalizeSpec(s:BuildingSpec):BuildingSpec {
  const num=(n:number,min:number,max:number)=>Math.max(min,Math.min(max,Number.isFinite(n)?n:min));
  return {...s,seed:Math.floor(num(s.seed,0,2147483647)), floors:isSingleStory(s.type)?1:Math.round(num(s.floors,1,12)),width:num(s.width,4,24),depth:num(s.depth,4,24),weathering:num(s.weathering,0,100)};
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
