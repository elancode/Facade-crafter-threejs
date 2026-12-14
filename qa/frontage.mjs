import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {MeshBasicMaterial} from 'three';

const vite=await createServer({server:{middlewareMode:true,hmr:false},appType:'custom'});
try {
  const {generateShopfrontScene}=await vite.ssrLoadModule('/src/project/generator.ts');
  const {neonPair,neonLegend,resolveNeon,BUSINESS_TYPES,NEON_STYLES,DEFAULT_SPEC,GROUND_FLOORS,BUILDING_TYPES,normalizeSpec,frontagePlan,massingForSpec}=await vite.ssrLoadModule('/src/project/procedural.ts');
  const {createMassingFromBoxes}=await vite.ssrLoadModule('/src/core/massingEngine.ts');
  const sample={...DEFAULT_SPEC,neon:'Regional',randomNeon:true};
  assert.equal(neonPair({...sample,randomNeon:false}),undefined);
  assert.equal(neonPair({...sample,neon:'Off'}),undefined);
  const rolls=Array.from({length:8},(_,neonRoll)=>neonPair({...sample,neonRoll})[0]);
  assert.equal(new Set(rolls).size,8);
  assert.deepEqual(neonPair(JSON.parse(JSON.stringify(sample))),neonPair(sample));
  assert.deepEqual(massingForSpec(sample),massingForSpec({...sample,neonRoll:3}));
  assert.ok(new Set(rolls.map((_,seed)=>neonPair({...sample,seed})[0])).size>1);
  const butcher={...sample,neonName:" Dinuzzios ",neonType:"Butcher"};
  for(const [neonText,expected] of [['Name','DINUZZIOS'],['Business type','BUTCHER'],['Name + type','DINUZZIOS BUTCHER'],['Auto','DINUZZIOS BUTCHER']]){
    assert.equal(neonLegend({...butcher,neonText},'style-b'),expected);
  }
  for(const type of ['Townhouse','Detached house','Apartment']){
    for(const style of ['style-a','style-b','style-c']){
      const home={...sample,type,business:'None'};
      assert.equal(neonLegend(home,style),neonLegend({...home,neonText:'Name'},style));
      assert.doesNotMatch(neonLegend(home,style),/^(HOUSE|MAISON|HOME|VILLA|APTS)$/);
    }
  }
  const mat=new MeshBasicMaterial();
  const set=()=>new Proxy({}, {get:()=>mat});
  const materials={getStyleSet:set,tenantSet:set};
  let count=0;
  for(const type of BUILDING_TYPES)for(const groundFloor of GROUND_FLOORS){
    for(const width of [4,14,24]){
      const s=normalizeSpec({...DEFAULT_SPEC,type,groundFloor,width,business:'Ramen shop',secondBusiness:'Sushi bar'});
      const box=massingForSpec(s)[0];
      const frontage=type==='Corner building'?box.max[0]-box.min[0]:s.width;
      const plan=frontagePlan(s,frontage);
      assert(Math.abs(plan.reduce((sum,p)=>sum+p.width,0)-frontage)<1e-6);
      if(groundFloor!=='Default'&&groundFloor!=='Commercial storefront')assert(plan.every(p=>p.width>=4));
      assert.equal(plan.some(p=>p.kind==='second'),groundFloor==='Multiple storefronts');
      if(type==='Hotel')assert.equal(plan[0].kind,'lobby');
      if(['Hotel','Apartment','Detached house','Office','Warehouse','Townhouse'].includes(type)&&groundFloor==='Default')assert.equal(s.business,'None');
      count++;
    }
  }
  console.log(count,'frontage plans');
  count=0;
  for(const groundFloor of GROUND_FLOORS)for(const neon of NEON_STYLES){
    for(const style of ['style-a','style-b','style-c']){
      const s=normalizeSpec({...DEFAULT_SPEC,type:'Hotel',groundFloor,width:14,floors:4,business:'Ramen shop',secondBusiness:'Sushi bar',neon});
      const state=createMassingFromBoxes(massingForSpec(s));
      const {group}=generateShopfrontScene(state,style,'mood-c',true,true,materials,s);
      const has=k=>Boolean(group.getObjectByName('batch_'+k));
      assert(has('hotelSign'));
      assert.equal(has('neonPanel'),neon!=='Off');
      assert.equal(has('fasciaSign'),s.business!=='None');
      let signs=0;
      group.traverse(obj=>{
        if(!obj.isMesh)return;
        if(obj.name==='batch_fasciaSign')signs++;
        for(const attr of Object.values(obj.geometry.attributes))assert(attr.array.every(Number.isFinite));
        obj.geometry.dispose();
      });
      if(groundFloor==='Multiple storefronts')assert.equal(signs,2);
      count++;
    }
  }
  console.log(count,'hotel scenes');
  count=0;
  for(const [style,regional] of [['style-a','Paris'],['style-b','Western'],['style-c','Tokyo']]){
    assert.equal(resolveNeon(style,'Regional'),regional);
    for(const neon of NEON_STYLES){
      if(neon!=='Regional')assert.equal(resolveNeon(style,neon),neon);
      for(const business of BUSINESS_TYPES){
        const label=neonLegend({...DEFAULT_SPEC,business,neon},style);
        assert.equal(Boolean(label),neon!=='Off');
      }
      for(const type of BUILDING_TYPES)for(const randomNeon of [false,true]){
        const s=normalizeSpec({...DEFAULT_SPEC,type,neon,randomNeon,business:'None'});
        const state=createMassingFromBoxes(massingForSpec(s));
        const {group,dynamicLights}=generateShopfrontScene(state,style,'mood-c',false,false,materials,s);
        const panel=group.getObjectByName('batch_neonPanel');
        assert.equal(Boolean(panel),neon!=='Off',type+' '+style+' '+neon);
        assert.equal(dynamicLights.filter(l=>l.kind==='neon').length,neon==='Off'?0:1);
        if(panel&&randomNeon)assert.equal(dynamicLights.find(l=>l.kind==='neon').light.color.getHexString(),neonPair(s)[0].slice(1));
        if(panel)assert(panel.geometry.attributes.position.array.every(Number.isFinite));
        group.traverse(obj=>{if(obj.isMesh)obj.geometry.dispose()});
        count++;
      }
    }
  }
  console.log(count,'building / region / neon cases');
}finally{await vite.close()}
