// Run with node qa/geometry.mjs after npm ci. No GPU or image assets needed.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'vite';
import { MeshBasicMaterial } from 'three';

const vite = await createServer({server: {middlewareMode: true, hmr: false}, appType: 'custom'});
try {
  const {generateShopfrontScene} = await vite.ssrLoadModule('/src/project/generator.ts');
  const {DEFAULT_SPEC, massingForSpec} = await vite.ssrLoadModule('/src/project/procedural.ts');
  const {createMassingFromBoxes} = await vite.ssrLoadModule('/src/core/massingEngine.ts');
  const material = new MeshBasicMaterial();
  const materials = {getStyleSet: () => new Proxy({}, {get: () => material})};
  function check(spec) {
    const state = createMassingFromBoxes(massingForSpec(spec));
    const {group} = generateShopfrontScene(state,'style-c','mood-a',false,false,materials,spec);
    const hash = createHash('sha256');
    let triangles = 0, meshes = 0;
    group.traverse(mesh => {
      if (!mesh.isMesh) return;
      const g = mesh.geometry;
      for (const attr of Object.values(g.attributes)) {
        assert(attr.array.every(Number.isFinite), mesh.name);
        hash.update(attr.array);
      }
      triangles += (g.index?.count ?? g.attributes.position.count) / 3;
      meshes++;
      g.dispose();
    });
    assert(triangles > 0);
    const has = name => Boolean(group.getObjectByName('batch_' + name));
    assert.equal(has('fasciaSign'), spec.business !== 'None' && spec.signage);
    assert.equal(has('noren'), spec.business !== 'None');
    return {hash:hash.digest('hex'), triangles, meshes};
  }
  const results = [];
  for (const business of ['Ramen shop','Sushi bar','Izakaya','None']) {
    for (const [width,depth,floors] of [[4,4,1],[5.5,8.5,2],[9,9,4],[24,16,12]]) {
      for (const signage of [false,true]) {
        const spec = {...DEFAULT_SPEC, business, width, depth, floors, signage,
          type:business === 'None' ? 'Apartment' : 'Mixed-use'};
        const a = check(spec);
        assert.deepEqual(a,check(spec));
        results.push(a);
        if (width===5.5 && signage) console.log(business,a.triangles,'triangles',a.meshes,'meshes');
      }
    }
  }
  console.log(results.length,'configurations passed twice');
} finally {
  await vite.close();
}
