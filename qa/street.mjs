import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { MeshBasicMaterial } from 'three';

const vite = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
try {
  const {
    STREET_LAYOUTS,
    STREET_DENSITIES,
    STREET_DISTRICTS,
    STREET_NEON_MODES,
    DEFAULT_STREET_PARAMS,
    createStreetSpec,
    generateStreetScene,
    massingForStreet,
    getStreetBuildingWorldBounds,
    updateStreetBuilding,
    rerollStreetBuilding,
    computeStreetSummaryMetrics,
  } = await vite.ssrLoadModule('/src/project/street.ts');

  const baseMats = new Map();
  const getMat = (k) => {
    if (!baseMats.has(k)) baseMats.set(k, new MeshBasicMaterial());
    return baseMats.get(k);
  };
  const makeSet = () => new Proxy({}, { get: (_, k) => getMat(String(k)) });
  const makeBuildingSet = (_style, _spec, slotKey) =>
    new Proxy({}, { get: (_, k) => {
      const key = String(k);
      return ['fasciaSign', 'bladeSign', 'neonPanel', 'hotelSign'].includes(key)
        ? getMat(`${slotKey}:${key}`)
        : getMat(key);
    }});
  const materials = {
    getStyleSet: makeSet,
    tenantSet: makeSet,
    getBuildingSet: makeBuildingSet,
    getBuildingTenantSet: makeBuildingSet,
    barkMat: getMat('bark'),
    foliageMat: getMat('foliage'),
  };

  // 1. Determinism check
  const a = createStreetSpec(DEFAULT_STREET_PARAMS, 'style-a');
  const b = createStreetSpec(DEFAULT_STREET_PARAMS, 'style-a');
  assert.deepEqual(a, b, 'createStreetSpec must be deterministic');
  assert.equal(a.buildings.length, DEFAULT_STREET_PARAMS.count);

  // 2. Test all combinations of layout, density, district, style, neon across all 8 regions
  let cases = 0;
  for (const style of ['style-a', 'style-b', 'style-c', 'style-d', 'style-e', 'style-f', 'style-g', 'style-h']) {
    for (const layout of STREET_LAYOUTS) {
      for (const density of STREET_DENSITIES) {
        for (const district of STREET_DISTRICTS) {
          const neon = STREET_NEON_MODES[cases % STREET_NEON_MODES.length];
          const count = layout === 'Both sides' ? 4 : 5;
          const street = createStreetSpec(
            { ...DEFAULT_STREET_PARAMS, seed: 1000 + cases * 37, count, layout, density, district, neon },
            style
          );
          const expectedCount = layout === 'Both sides' ? count * 2 : count;
          assert.equal(street.buildings.length, expectedCount);

          // Check zero footprint overlaps on each side & crisp frontage alignment
          for (const side of ['north', 'south']) {
            const row = street.buildings.filter((s) => s.side === side).sort((u, v) => u.index - v.index);
            if (row.length === 0) continue;
            const frontZ = row[0].frontZ;
            for (let i = 0; i < row.length; i++) {
              assert.equal(row[i].frontZ, frontZ, 'All buildings on a side must share build-to frontage line');
              const wb = getStreetBuildingWorldBounds(row[i]);
              assert(wb.maxX > wb.minX && wb.maxZ > wb.minZ && wb.maxY > 0);
              if (i > 0) {
                const prev = getStreetBuildingWorldBounds(row[i - 1]);
                assert(
                  wb.minX >= prev.maxX - 1e-3,
                  `Overlap detected on ${side} between ${row[i - 1].id} (${prev.maxX}) and ${row[i].id} (${wb.minX})`
                );
                if (density === 'Attached') {
                  assert(Math.abs(wb.minX - prev.maxX) < 0.02, 'Attached buildings should touch flush');
                } else if (density === 'Spaced') {
                  assert(wb.minX - prev.maxX >= 1.4, 'Spaced buildings should maintain gaps');
                }
              }
            }
          }

          // Check massing matches building world bounds
          const massing = massingForStreet(street);
          assert(massing.length >= street.buildings.length);
          for (const box of massing) {
            assert(box.max[0] > box.min[0] && box.max[1] > box.min[1] && box.max[2] > box.min[2]);
            assert([...box.min, ...box.max].every(Number.isFinite));
          }

          // Build 3D scene and validate all geometries & light budgeting
          const res = generateStreetScene(street, style, 'mood-c', true, true, materials);
          assert(res.bounds.max.x > res.bounds.min.x);
          assert(res.bounds.max.z > res.bounds.min.z);
          assert(res.dynamicLights.length <= 20, `Dynamic light budget exceeded: ${res.dynamicLights.length}`);

          let meshCount = 0;
          res.group.traverse((obj) => {
            if (!obj.isMesh) return;
            meshCount++;
            for (const attr of Object.values(obj.geometry.attributes)) {
              assert(attr.array.every(Number.isFinite), 'All vertex attributes must be finite');
            }
            obj.geometry.dispose();
          });
          assert(meshCount >= 10 && meshCount <= 90, `Expected batched mesh count in [10..90], got ${meshCount}`);

          const summary = computeStreetSummaryMetrics(street);
          assert.equal(summary.buildings, expectedCount);
          assert(summary.lengthMeters > 10);
          cases++;
        }
      }
    }
  }
  console.log(cases, 'street layout/district/style scenes validated');

  // 3. Test editing & rerolling an individual building preserves zero overlap
  let edited = createStreetSpec({ ...DEFAULT_STREET_PARAMS, layout: 'Both sides', count: 4, density: 'Attached' }, 'style-a');
  edited = updateStreetBuilding(edited, 'north-1', (s) => ({ ...s, type: 'Hotel', width: 15, floors: 6 }));
  edited = rerollStreetBuilding(edited, 'south-2', 'style-a', 99991);
  for (const side of ['north', 'south']) {
    const row = edited.buildings.filter((s) => s.side === side).sort((u, v) => u.index - v.index);
    for (let i = 1; i < row.length; i++) {
      const prev = getStreetBuildingWorldBounds(row[i - 1]);
      const curr = getStreetBuildingWorldBounds(row[i]);
      assert(Math.abs(curr.minX - prev.maxX) < 0.02, 'Reflow after editing width must remain flush with zero overlap');
    }
  }
  console.log('Individual building edit & reroll reflow validated');
} finally {
  await vite.close();
}
