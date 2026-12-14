import React, {useState} from 'react';
import type { StyleKey } from '../core/types';
import { neonPair, neonText, NEON_TEXT, NEON_STYLES, GROUND_FLOORS, defaultTenant, minFrontage, usesTenant, type GroundFloor, BUILDING_TYPES, BUSINESS_TYPES, DEFAULT_SPEC, isSingleStory, normalizeSpec, randomSpec, type BuildingSpec } from '../project/procedural';
interface Props { style:StyleKey; onStyle:(s:StyleKey)=>void; onGenerate:(s:BuildingSpec)=>void; onExport:()=>void; active:boolean; }
export function GeneratorPanel({style,onStyle,onGenerate,onExport,active}:Props) {
  const [spec,setSpec]=useState<BuildingSpec>(DEFAULT_SPEC);
  const change=<K extends keyof BuildingSpec>(key:K,value:BuildingSpec[K])=>setSpec(s=>({...s,[key]:value}));
  // A single-story constraint applies only to the generated model.
  const updateDraft=(next:BuildingSpec)=>setSpec(previous=>
    isSingleStory(next.type)?{...next,floors:previous.floors}:next);
  const apply=(s:BuildingSpec)=>{
    const next=normalizeSpec(s);
    updateDraft(next);
    onGenerate(next);
  };
  const pair=neonPair(spec);
  const wording=neonText(spec,style);
  const mode=spec.groundFloor??'Default';
  const commercial=usesTenant(spec.type,mode);
  const minimum=minFrontage(spec.type,mode);
  const chooseType=(type:BuildingSpec['type'])=>setSpec({...spec,type,groundFloor:'Default',business:defaultTenant(type),secondBusiness:undefined});
  const chooseMode=(groundFloor:GroundFloor)=>updateDraft(normalizeSpec({...spec,groundFloor}));
  const tenants=BUSINESS_TYPES.filter(v=>v!=='None');
  const nextSeed=()=>Math.floor(Math.random()*2147483647);
  const label:React.CSSProperties={display:'flex',flexDirection:'column',gap:3,fontSize:10,fontWeight:600,color:'#56616d'};
  const input:React.CSSProperties={font:'inherit',fontSize:12,color:'#172331',background:'#fff',border:'1px solid #d5dce4',borderRadius:5,padding:'5px 7px',minWidth:0};
  return <section aria-label="Procedural building controls" style={{display:'flex',gap:10,alignItems:'end',flexWrap:'wrap',padding:'8px 14px',borderBottom:'1px solid #d5dce4',background:'#f6f8fa',flexShrink:0,zIndex:29}}>
    <div style={{fontSize:12,fontWeight:700,alignSelf:'center'}}>Generate<br/><span style={{fontSize:10,fontWeight:400,color:'#657080'}}>{active?'Procedural mode':'Preset mode'}</span></div>
    <label style={label}>Building<select style={input} value={spec.type} onChange={e=>chooseType(e.target.value as BuildingSpec['type'])}>{BUILDING_TYPES.map(v=><option key={v}>{v}</option>)}</select></label>
    <label style={label}>Region<select style={input} value={style} onChange={e=>onStyle(e.target.value as StyleKey)}><option value="style-a">French / Paris</option><option value="style-b">American / SoHo</option><option value="style-c">Japanese / Tokyo</option></select></label>
    <label style={label}>Ground floor<select aria-label="Ground floor" style={input} value={mode} onChange={e=>chooseMode(e.target.value as GroundFloor)}>
      {GROUND_FLOORS.filter(v=>spec.type!=='Hotel'||v!=='Commercial storefront').map(v=><option value={v} key={v}>{v==='Default'&&spec.type==='Hotel'?'Hotel lobby only':v==='Multiple storefronts'&&spec.type==='Hotel'?'Lobby and two storefronts':v}</option>)}
    </select></label>
    {commercial&&<label style={label}>Business<select aria-label="Business" style={input} value={spec.business} onChange={e=>change('business',e.target.value as BuildingSpec['business'])}>{tenants.map(v=><option key={v}>{v}</option>)}</select></label>}
    {mode==='Multiple storefronts'&&<label style={label}>Second business<select aria-label="Second business" style={input} value={spec.secondBusiness} onChange={e=>change('secondBusiness',e.target.value as BuildingSpec['business'])}>{tenants.map(v=><option key={v}>{v}</option>)}</select></label>}
    <label style={label}>Floors<input style={{...input,width:55}} type="number" min={1} max={12} disabled={isSingleStory(spec.type)} value={isSingleStory(spec.type)?1:spec.floors} onChange={e=>change('floors',Number(e.target.value))}/></label>
    <label style={label}>Width (m)<input style={{...input,width:60}} type="number" min={minimum} max={24} step={.5} value={spec.width} onChange={e=>change('width',Number(e.target.value))}/></label>
    {minimum>4&&<small style={{fontSize:10}}>Min. {minimum} m</small>}
    <label style={label}>Depth (m)<input style={{...input,width:60}} type="number" min={4} max={24} step={.5} value={spec.depth} onChange={e=>change('depth',Number(e.target.value))}/></label>
    <label style={label}>Roof<select style={input} value={spec.roof} onChange={e=>change('roof',e.target.value as BuildingSpec['roof'])}>{['Regional','Flat','Gabled'].map(v=><option key={v}>{v}</option>)}</select></label>
    <label style={label}>Neon<select aria-label="Neon" style={input} value={spec.neon??'Off'} onChange={e=>change('neon',e.target.value as BuildingSpec['neon'])}>{NEON_STYLES.map(v=><option key={v}>{v}</option>)}</select></label>
    {spec.neon&&spec.neon!=='Off'&&<label style={label}>Neon height (m)<input style={{...input,width:70}} type="number" min={2} max={10} step={.5} value={spec.neonHeight??6} onChange={e=>change('neonHeight',Number(e.target.value))}/></label>}
    {spec.neon&&spec.neon!=='Off'&&<>
      <label style={label}>Neon text<select style={input} value={spec.neonText??'Auto'} onChange={e=>change('neonText',e.target.value as BuildingSpec['neonText'])}>
        {NEON_TEXT.map(v=><option key={v}>{v}</option>)}
      </select></label>
      {spec.neonText!=='Business type'&&<label style={label}>Sign name<input style={{...input,width:114}} maxLength={18} placeholder={wording.fallback} value={spec.neonName??''} onChange={e=>change('neonName',e.target.value)}/></label>}
      {spec.neonText!=='Name'&&<label style={label}>Type on sign<input style={{...input,width:106}} maxLength={18} placeholder={wording.defaultLabel} value={spec.neonType??''} onChange={e=>change('neonType',e.target.value)}/></label>}
      <small style={{fontSize:11,color:'#245e50',alignSelf:'center',maxWidth:150,overflowWrap:'anywhere'}}>{wording.parts.join(' ')}</small>
      <label style={label}>Random colors<input type="checkbox" checked={!!spec.randomNeon} onChange={e=>apply({...spec,randomNeon:e.target.checked})}/></label>
      {pair&&<button style={{...input,cursor:'pointer'}} onClick={()=>apply({...spec,neonRoll:(spec.neonRoll??0)+1})}>
        {pair.map(color=><span key={color} style={{display:'inline-block',width:11,height:11,background:color,borderRadius:'50%',marginRight:3}}/>)}
        Reroll colors
      </button>}
    </>}
    <label style={label}>Weathering<select style={input} value={spec.weathering} onChange={e=>change('weathering',Number(e.target.value))}>
      {Array.from(new Set([0,10,25,40,50,75,100,spec.weathering])).sort((a,b)=>a-b).map(n=><option key={n} value={n}>{n===0?'New':n===100?'Heavy':n+'%'}</option>)}
    </select></label>
    <label style={label}>Seed<input style={{...input,width:100}} type="number" min={0} max={2147483647} value={spec.seed} onChange={e=>change('seed',Number(e.target.value))}/></label>
    <button style={{...input,background:'#245e50',color:'white',cursor:'pointer',fontWeight:700}} onClick={()=>apply(spec)}>Generate</button>
    <button style={{...input,cursor:'pointer'}} onClick={()=>apply({...spec,seed:nextSeed()})}>New seed</button>
    <button style={{...input,cursor:'pointer'}} onClick={()=>apply(randomSpec(spec,nextSeed()))}>Randomize size</button>
    <button style={{...input,cursor:'pointer'}} onClick={onExport}>Export JSON</button>
    <div style={{display:'flex',gap:5,alignItems:'center',borderLeft:'1px solid #d5dce4',paddingLeft:10}}>
      {style==='style-c' && commercial && [spec.business,spec.secondBusiness].some(b=>b&&['Ramen shop','Sushi bar','Izakaya'].includes(b)) && <label style={label}>Restaurant signs<input type="checkbox" checked={spec.signage!==false} onChange={e=>apply({...spec,signage:e.target.checked})}/></label>}
      <span style={{fontSize:10,color:'#56616d',fontWeight:600}}>Tokyo quick starts</span>
      <button style={{...input,cursor:'pointer'}} onClick={()=>{onStyle('style-c');apply({...spec,type:'Hotel',groundFloor:'Default',business:'None',width:14,depth:13,floors:5,roof:'Regional'});}}>Hotel</button>
      {(['Ramen shop','Sushi bar','Izakaya'] as const).map(b=><button key={b} style={{...input,cursor:'pointer'}} onClick={()=>{onStyle('style-c');apply({...spec,type:'Mixed-use',groundFloor:'Commercial storefront',business:b,floors:b==='Ramen shop'?2:3,width:b==='Ramen shop'?5.5:6,depth:8.5,roof:'Regional',weathering:b==='Sushi bar'?10:40});}}>{b}</button>)}
    </div>
  </section>;
}
