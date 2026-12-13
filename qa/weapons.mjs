import assert from 'node:assert/strict';
import { createServer } from 'vite';

const vite = await createServer({
  server: { middlewareMode: true, hmr: false },
  optimizeDeps: { noDiscovery: true },
  appType: 'custom',
});
try {
  const {
    WEAPON_PRESETS,
    defaultSpecForArchetype,
    generateWeapon,
    randomizeWeaponSpec,
  } = await vite.ssrLoadModule('/src/weapons/generator.ts');
  const { WeaponMaterialLibrary } = await vite.ssrLoadModule('/src/weapons/materials.ts');
  const {
    FIREARM_ARCHETYPES,
    MELEE_ARCHETYPES,
    DEFAULT_UE5_EXPORT_OPTIONS,
  } = await vite.ssrLoadModule('/src/weapons/types.ts');
  const {
    buildUE5Manifest,
    buildUE5PythonImportScript,
    exportWeaponOBJ,
    prepareUE5ExportScene,
    threeToUE5Cm,
  } = await vite.ssrLoadModule('/src/weapons/ue5Export.ts');

  const matLib = new WeaponMaterialLibrary();

  // 1. Validate all 8 curated presets
  for (const preset of WEAPON_PRESETS) {
    const mats = matLib.applySpec(preset.spec);
    const buildA = generateWeapon(preset.spec, mats);
    const buildB = generateWeapon(preset.spec, mats);

    assert.equal(buildA.metrics.triangles, buildB.metrics.triangles, `Determinism failed for ${preset.id}`);
    assert.deepEqual(buildA.sockets, buildB.sockets, `Socket determinism failed for ${preset.id}`);
    assert(buildA.metrics.triangles > 100, `Expected detailed mesh for ${preset.id}, got ${buildA.metrics.triangles}`);
    assert(buildA.metrics.lengthCm > 15 && buildA.metrics.lengthCm < 250, `Unrealistic lengthCm for ${preset.id}: ${buildA.metrics.lengthCm}`);
    assert(buildA.sockets.some((s) => s.name === 'SOCKET_Grip'), `Missing SOCKET_Grip on ${preset.id}`);
    assert(buildA.collisions.length >= 2, `Expected >=2 UBX collisions on ${preset.id}`);

    // Verify finite vertex attributes everywhere
    buildA.root.traverse((obj) => {
      if (!obj.isMesh) return;
      for (const attr of Object.values(obj.geometry.attributes)) {
        assert(attr.array.every(Number.isFinite), `Non-finite attribute on ${preset.id}/${obj.name}`);
      }
      obj.geometry.dispose();
    });
    buildB.root.traverse((obj) => { if (obj.isMesh) obj.geometry.dispose(); });
  }

  // 2. Validate every single firearm & melee archetype + LOD reduction + pivot modes
  const allArchetypes = [
    ...FIREARM_ARCHETYPES.map((a) => a.id),
    ...MELEE_ARCHETYPES.map((a) => a.id),
  ];
  assert.equal(allArchetypes.length, 12);

  for (const arch of allArchetypes) {
    const baseSpec = defaultSpecForArchetype(arch);
    const lodTris = [];
    for (const lod of [0, 1, 2]) {
      const spec = { ...baseSpec, lod };
      const build = generateWeapon(spec, matLib.applySpec(spec));
      lodTris.push(build.metrics.triangles);
      assert(build.metrics.subMeshes >= 3, `Expected modular submeshes on ${arch}`);
      build.root.traverse((obj) => { if (obj.isMesh) obj.geometry.dispose(); });
    }
    assert(
      lodTris[0] > lodTris[1] && lodTris[1] >= lodTris[2],
      `Expected LOD triangle reduction on ${arch}: LOD0=${lodTris[0]}, LOD1=${lodTris[1]}, LOD2=${lodTris[2]}`
    );

    // Pivot alignment checks
    const comSpec = { ...baseSpec, pivotMode: 'center-of-mass' };
    const comBuild = generateWeapon(comSpec, matLib.applySpec(comSpec));
    const comCenter = [
      (comBuild.bounds.min.x + comBuild.bounds.max.x) * 0.5,
      (comBuild.bounds.min.y + comBuild.bounds.max.y) * 0.5,
      (comBuild.bounds.min.z + comBuild.bounds.max.z) * 0.5,
    ];
    assert(Math.hypot(...comCenter) < 1e-3, `Center-of-mass pivot not centered on ${arch}`);
    comBuild.root.traverse((obj) => { if (obj.isMesh) obj.geometry.dispose(); });

    const botSpec = { ...baseSpec, pivotMode: 'bottom-center' };
    const botBuild = generateWeapon(botSpec, matLib.applySpec(botSpec));
    assert(Math.abs(botBuild.bounds.min.y) < 1e-3, `Bottom-center pivot minY != 0 on ${arch}`);
    botBuild.root.traverse((obj) => { if (obj.isMesh) obj.geometry.dispose(); });
  }

  // 3. Validate randomized variations
  for (let i = 0; i < 12; i++) {
    const spec = randomizeWeaponSpec(WEAPON_PRESETS[0].spec, 5000 + i * 193, false);
    const build = generateWeapon(spec, matLib.applySpec(spec));
    assert(build.metrics.triangles > 80);
    build.root.traverse((obj) => { if (obj.isMesh) obj.geometry.dispose(); });
  }

  // 4. Validate UE5 coordinate conversion, export scene hierarchy, OBJ export, JSON manifest & Python script
  assert.deepEqual(threeToUE5Cm([0.5, 0.1, 0.02]), [50, 2, 10]);

  const sampleSpec = WEAPON_PRESETS[0].spec;
  const sampleBuild = generateWeapon(sampleSpec, matLib.applySpec(sampleSpec));

  const { scene: exportScene, dispose: disposeExport } = prepareUE5ExportScene(
    sampleBuild,
    sampleSpec,
    { ...DEFAULT_UE5_EXPORT_OPTIONS, scaleMode: 'centimeters-ue5', axisConvention: 'ue5-native-z-up' }
  );
  const nodeNames = [];
  exportScene.traverse((o) => nodeNames.push(o.name));
  assert(nodeNames.includes('SOCKET_Muzzle'), 'Export scene missing SOCKET_Muzzle');
  assert(nodeNames.includes('SOCKET_Grip'), 'Export scene missing SOCKET_Grip');
  assert(nodeNames.some((n) => n.startsWith('UBX_')), 'Export scene missing UBX_* collision mesh');
  assert(nodeNames.includes('SM_Receiver'), 'Export scene missing modular SM_Receiver');
  disposeExport();

  const objText = exportWeaponOBJ(sampleBuild, sampleSpec, DEFAULT_UE5_EXPORT_OPTIONS);
  assert(objText.includes('# Generated by UE5 Weapon Forge'), 'OBJ header missing');
  assert(objText.includes('\nv ') && objText.includes('\nf '), 'OBJ missing geometry vertices/faces');

  const manifest = buildUE5Manifest(sampleBuild, sampleSpec, DEFAULT_UE5_EXPORT_OPTIONS);
  assert.equal(manifest.assetName, 'SM_WPN_MK18_Carbine');
  assert(manifest.sockets.some((s) => s.name === 'SOCKET_Muzzle'));
  assert(manifest.materialSlots.length >= 3);

  const pyScript = buildUE5PythonImportScript(sampleBuild, sampleSpec, DEFAULT_UE5_EXPORT_OPTIONS);
  assert(pyScript.includes('import unreal'), 'Python script missing import unreal');
  assert(pyScript.includes('SOCKET_Muzzle'), 'Python script missing SOCKET_Muzzle');
  assert(pyScript.includes('unreal.StaticMeshSocket'), 'Python script missing StaticMeshSocket registration');

  sampleBuild.root.traverse((obj) => { if (obj.isMesh) obj.geometry.dispose(); });
  matLib.dispose();

  console.log(`PASS: Verified ${WEAPON_PRESETS.length} presets, ${allArchetypes.length} archetypes x 3 LODs, pivot modes, randomizer, and UE5 export pipeline.`);
} finally {
  await vite.close();
}
