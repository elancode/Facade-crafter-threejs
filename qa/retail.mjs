// Test the fixture meshes alone so signage and changes to the envelope cannot disguise identical layouts.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createServer} from 'vite';
import {MeshBasicMaterial} from 'three';
const vite=await createServer({server:{middlewareMode:true,hmr:false},appType:'custom'});
try {
  const {furnishRetail}=await vite.ssrLoadModule('/src/project/retail.ts');
  const {MaterialGeometryBatcher}=await vite.ssrLoadModule('/src/building/geometryBatcher.ts');
  const {DEFAULT_SPEC,BUSINESS_TYPES,isRetail}=await vite.ssrLoadModule('/src/project/procedural.ts');
  const mat=new MeshBasicMaterial();
  const materials=new Proxy({}, {get:()=>mat});
  const shops=BUSINESS_TYPES.filter(isRetail);
  function render(business,width,depth,seed){
    const b=new MaterialGeometryBatcher();
    furnishRetail(b,{...DEFAULT_SPEC,business,width,depth,seed},.32,depth-.32,width-.64,depth-.64,3.6);
    const group=b.buildMeshes(materials,{});
    const hash=createHash('sha256');
    let triangles=0;
    group.traverse(({geometry:g})=>{
      if(!g)return;
      const pos=g.attributes.position;
      assert(pos.array.every(Number.isFinite));
      g.computeBoundingBox();
      const {min,max}=g.boundingBox;
      assert(min.x>=0 && max.x<=width && min.z>=0 && max.z<=depth && min.y>=0 && max.y<=3.61,business+' exceeds tenant bounds');
      hash.update(pos.array);
      triangles+=(g.index?.count??pos.count)/3;
      g.dispose();
    });
    assert(triangles>0);
    return {digest:hash.digest('hex'),triangles};
  }
  for(const dimensions of [[4,4],[5.5,8.5],[8,9],[14,12],[24,24]])for(const seed of [48291,721]){
    const seen=new Set();
    for(const shop of shops){
      const a=render(shop,...dimensions,seed);
      assert.deepEqual(a,render(shop,...dimensions,seed));
      seen.add(a.digest);
      if(dimensions[0]===8 && seed===48291)console.log(shop,a.triangles);
    }
    assert.equal(seen.size,shops.length);
  }
  console.log(shops.length*10,'distinct-by-type, repeatable, bounded layouts passed');
}finally{await vite.close()}
