import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {MeshBasicMaterial} from 'three';

const vite=await createServer({server:{middlewareMode:true,hmr:false},appType:'custom'});
try {
  const {generateShopfrontScene}=await vite.ssrLoadModule('/src/project/generator.ts');
  const {DEFAULT_SPEC,GROUND_FLOORS,BUILDING_TYPES,normalizeSpec,frontagePlan,massingForSpec}=await vite.ssrLoadModule('/src/project/procedural.ts');
  const {createMassingFromBoxes}=await vite.ssrLoadModule('/src/core/massingEngine.ts');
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
  for(const groundFloor of GROUND_FLOORS)for(const neon of ['Off','Tokyo','Chinatown']){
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
}finally{await vite.close()}
