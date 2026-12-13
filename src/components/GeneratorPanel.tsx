import React, {useState} from 'react';
import type { StyleKey } from '../core/types';
import { BUILDING_TYPES, BUSINESS_TYPES, DEFAULT_SPEC, isSingleStory, normalizeSpec, randomSpec, type BuildingSpec } from '../project/procedural';
interface Props { style:StyleKey; onStyle:(s:StyleKey)=>void; onGenerate:(s:BuildingSpec)=>void; onExport:()=>void; active:boolean; }
export function GeneratorPanel({style,onStyle,onGenerate,onExport,active}:Props) {
  const [spec,setSpec]=useState<BuildingSpec>(DEFAULT_SPEC);
  const change=<K extends keyof BuildingSpec>(key:K,value:BuildingSpec[K])=>setSpec(s=>({...s,[key]:value}));
  const apply=(s:BuildingSpec)=>{const next=normalizeSpec(s);setSpec(next);onGenerate(next);};
  const nextSeed=()=>Math.floor(Math.random()*2147483647);
  const label:React.CSSProperties={display:'flex',flexDirection:'column',gap:3,fontSize:10,fontWeight:600,color:'#56616d'};
  const input:React.CSSProperties={font:'inherit',fontSize:12,color:'#172331',background:'#fff',border:'1px solid #d5dce4',borderRadius:5,padding:'5px 7px',minWidth:0};
  return <section aria-label="Procedural building controls" style={{display:'flex',gap:10,alignItems:'end',flexWrap:'wrap',padding:'8px 14px',borderBottom:'1px solid #d5dce4',background:'#f6f8fa',flexShrink:0,zIndex:29}}>
    <div style={{fontSize:12,fontWeight:700,alignSelf:'center'}}>Generate<br/><span style={{fontSize:10,fontWeight:400,color:'#657080'}}>{active?'Procedural mode':'Preset mode'}</span></div>
    <label style={label}>Building<select style={input} value={spec.type} onChange={e=>change('type',e.target.value as BuildingSpec['type'])}>{BUILDING_TYPES.map(v=><option key={v}>{v}</option>)}</select></label>
    <label style={label}>Region<select style={input} value={style} onChange={e=>onStyle(e.target.value as StyleKey)}><option value="style-a">French / Paris</option><option value="style-b">American / SoHo</option><option value="style-c">Japanese / Tokyo</option></select></label>
    <label style={label}>Business<select style={input} value={spec.business} onChange={e=>change('business',e.target.value as BuildingSpec['business'])}>{BUSINESS_TYPES.map(v=><option key={v}>{v}</option>)}</select></label>
    <label style={label}>Floors<input style={{...input,width:55}} type="number" min={1} max={12} disabled={isSingleStory(spec.type)} value={isSingleStory(spec.type)?1:spec.floors} onChange={e=>change('floors',Number(e.target.value))}/></label>
    <label style={label}>Width (m)<input style={{...input,width:60}} type="number" min={4} max={24} step={.5} value={spec.width} onChange={e=>change('width',Number(e.target.value))}/></label>
    <label style={label}>Depth (m)<input style={{...input,width:60}} type="number" min={4} max={24} step={.5} value={spec.depth} onChange={e=>change('depth',Number(e.target.value))}/></label>
    <label style={label}>Roof<select style={input} value={spec.roof} onChange={e=>change('roof',e.target.value as BuildingSpec['roof'])}>{['Regional','Flat','Gabled'].map(v=><option key={v}>{v}</option>)}</select></label>
    <label style={label}>Weathering %<input style={{...input,width:65}} type="number" min={0} max={100} value={spec.weathering} onChange={e=>change('weathering',Number(e.target.value))}/></label>
    <label style={label}>Seed<input style={{...input,width:100}} type="number" min={0} max={2147483647} value={spec.seed} onChange={e=>change('seed',Number(e.target.value))}/></label>
    <button style={{...input,background:'#245e50',color:'white',cursor:'pointer',fontWeight:700}} onClick={()=>apply(spec)}>Generate</button>
    <button style={{...input,cursor:'pointer'}} onClick={()=>apply({...spec,seed:nextSeed()})}>New seed</button>
    <button style={{...input,cursor:'pointer'}} onClick={()=>apply(randomSpec(spec,nextSeed()))}>Randomize size</button>
    <button style={{...input,cursor:'pointer'}} onClick={onExport}>Export JSON</button>
    <div style={{display:'flex',gap:5,alignItems:'center',borderLeft:'1px solid #d5dce4',paddingLeft:10}}>
      {style==='style-c' && <label style={label}>Restaurant signs<input type="checkbox" checked={spec.signage!==false} onChange={e=>apply({...spec,signage:e.target.checked})}/></label>}
      <span style={{fontSize:10,color:'#56616d',fontWeight:600}}>Tokyo quick starts</span>
      {(['Ramen shop','Sushi bar','Izakaya'] as const).map(b=><button key={b} style={{...input,cursor:'pointer'}} onClick={()=>{onStyle('style-c');apply({...spec,type:'Mixed-use',business:b,floors:b==='Ramen shop'?2:3,width:b==='Ramen shop'?5.5:6,depth:8.5,roof:'Regional',weathering:b==='Sushi bar'?10:40});}}>{b}</button>)}
    </div>
  </section>;
}
