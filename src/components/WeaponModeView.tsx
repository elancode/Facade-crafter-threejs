import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Check,
  Code2,
  Copy,
  Crosshair,
  Dices,
  Download,
  Eye,
  FileCode2,
  FileJson,
  Flame,
  Grid3x3,
  Layers,
  Moon,
  Package,
  RotateCw,
  Shield,
  Shuffle,
  Sliders,
  Sparkles,
  Sun,
  Swords,
  Wrench,
} from 'lucide-react';
import { GPUBackendKind } from '../viewports/WebGPUStudioViewport';
import {
  categoryForArchetype,
  defaultSpecForArchetype,
  randomizeWeaponSpec,
} from '../weapons/generator';
import {
  BarrelProfile,
  BladeProfile,
  DEFAULT_UE5_EXPORT_OPTIONS,
  FIREARM_ARCHETYPES,
  GripStyle,
  GuardStyle,
  HandguardStyle,
  MagazineStyle,
  MELEE_ARCHETYPES,
  MuzzleDevice,
  OpticStyle,
  PommelStyle,
  ReceiverStyle,
  StockStyle,
  UE5ExportOptions,
  UnderbarrelStyle,
  WEAPON_FINISHES,
  WeaponArchetype,
  WeaponBuildResult,
  WeaponCameraPreset,
  WeaponCategory,
  WeaponLightingMood,
  WeaponLODLevel,
  WeaponSpec,
} from '../weapons/types';
import {
  buildUE5Manifest,
  buildUE5PythonImportScript,
  exportWeaponGLB,
  exportWeaponOBJ,
  getUE5AssetName,
  threeToUE5Cm,
  triggerFileDownload,
} from '../weapons/ue5Export';
import { ProjectedSocketBadge, WeaponViewport } from '../weapons/WeaponViewport';

interface WeaponModeViewProps {
  spec: WeaponSpec;
  onChangeSpec: (next: WeaponSpec) => void;
  onBuildMetrics: (build: WeaponBuildResult) => void;
  resetCameraNonce: number;
  turntable: boolean;
  onToggleTurntable: () => void;
}

declare global {
  interface Window {
    __vcWeaponStudio?: {
      isReady: () => boolean;
      setSpec: (partial: Partial<WeaponSpec>) => void;
      setArchetype: (arch: WeaponArchetype) => void;
      setMood: (mood: WeaponLightingMood) => void;
      setCameraPreset: (preset: WeaponCameraPreset) => void;
      setExploded: (enabled: boolean) => void;
      setShowSockets: (enabled: boolean) => void;
      setShowCollisions: (enabled: boolean) => void;
      getMetrics: () => WeaponBuildResult['metrics'] | null;
      getSockets: () => WeaponBuildResult['sockets'];
    };
  }
}

type SidebarTab = 'build' | 'materials' | 'ue5';

export const WeaponModeView: React.FC<WeaponModeViewProps> = ({
  spec,
  onChangeSpec,
  onBuildMetrics,
  resetCameraNonce,
  turntable,
  onToggleTurntable,
}) => {
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('build');
  const [exportOptions, setExportOptions] = useState<UE5ExportOptions>(DEFAULT_UE5_EXPORT_OPTIONS);
  const [mood, setMood] = useState<WeaponLightingMood>('tactical');
  const [cameraPreset, setCameraPreset] = useState<WeaponCameraPreset>('hero');
  const [showSockets, setShowSockets] = useState<boolean>(true);
  const [showCollisions, setShowCollisions] = useState<boolean>(false);
  const [showGrid, setShowGrid] = useState<boolean>(true);
  const [showWireframe, setShowWireframe] = useState<boolean>(false);
  const [exploded, setExploded] = useState<boolean>(false);
  const [gpuBackend, setGpuBackend] = useState<GPUBackendKind | null>(null);
  const [build, setBuild] = useState<WeaponBuildResult | null>(null);
  const [socketBadges, setSocketBadges] = useState<ProjectedSocketBadge[]>([]);
  const [exporting, setExporting] = useState<boolean>(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [copiedScript, setCopiedScript] = useState<boolean>(false);
  const [showScriptPreview, setShowScriptPreview] = useState<boolean>(false);

  const viewportHostRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<WeaponViewport | null>(null);
  const prevArchetypeRef = useRef<WeaponArchetype>(spec.archetype);
  const specRef = useRef<WeaponSpec>(spec);
  specRef.current = spec;

  const updateSpec = useCallback(
    <K extends keyof WeaponSpec>(key: K, value: WeaponSpec[K]) => {
      onChangeSpec({ ...specRef.current, [key]: value });
    },
    [onChangeSpec]
  );

  const selectArchetype = useCallback(
    (arch: WeaponArchetype) => {
      onChangeSpec(defaultSpecForArchetype(arch, specRef.current));
    },
    [onChangeSpec]
  );

  const selectCategory = useCallback(
    (cat: WeaponCategory) => {
      if (categoryForArchetype(specRef.current.archetype) === cat) return;
      const defaultArch: WeaponArchetype = cat === 'firearm' ? 'assault-rifle' : 'sword';
      onChangeSpec(defaultSpecForArchetype(defaultArch, specRef.current));
    },
    [onChangeSpec]
  );

  // Mount / dispose dedicated 3D weapon viewport
  useEffect(() => {
    if (!viewportHostRef.current) return;
    const vp = new WeaponViewport(viewportHostRef.current, {
      onBackendReady: (b) => setGpuBackend(b),
      onBuildUpdated: (res) => {
        setBuild(res);
        onBuildMetrics(res);
      },
      onProjectedSockets: (badges) => setSocketBadges(badges),
    });
    viewportRef.current = vp;
    return () => {
      vp.dispose();
      viewportRef.current = null;
    };
  }, [onBuildMetrics]);

  // Regenerate weapon mesh whenever spec changes
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const archetypeChanged = prevArchetypeRef.current !== spec.archetype;
    prevArchetypeRef.current = spec.archetype;
    vp.updateWeapon(spec, archetypeChanged || !vp.getCurrentBuild());
  }, [spec]);

  useEffect(() => { viewportRef.current?.applyMood(mood); }, [mood]);
  useEffect(() => { viewportRef.current?.setShowSockets(showSockets); }, [showSockets]);
  useEffect(() => { viewportRef.current?.setShowCollisions(showCollisions); }, [showCollisions]);
  useEffect(() => { viewportRef.current?.setShowGrid(showGrid); }, [showGrid]);
  useEffect(() => { viewportRef.current?.setShowWireframe(showWireframe); }, [showWireframe]);
  useEffect(() => { viewportRef.current?.setExploded(exploded); }, [exploded]);
  useEffect(() => { viewportRef.current?.setTurntable(turntable); }, [turntable]);

  useEffect(() => {
    if (resetCameraNonce > 0) {
      setCameraPreset('hero');
      viewportRef.current?.setCameraPreset('hero');
    }
  }, [resetCameraNonce]);

  const handleCameraPreset = useCallback((preset: WeaponCameraPreset) => {
    setCameraPreset(preset);
    viewportRef.current?.setCameraPreset(preset);
  }, []);

  // Expose QA & automation hook
  useEffect(() => {
    window.__vcWeaponStudio = {
      isReady: () => Boolean(gpuBackend && viewportRef.current?.getCurrentBuild()),
      setSpec: (partial) => onChangeSpec({ ...specRef.current, ...partial }),
      setArchetype: (arch) => selectArchetype(arch),
      setMood: (m) => setMood(m),
      setCameraPreset: (p) => handleCameraPreset(p),
      setExploded: (e) => setExploded(e),
      setShowSockets: (s) => setShowSockets(s),
      setShowCollisions: (c) => setShowCollisions(c),
      getMetrics: () => viewportRef.current?.getCurrentBuild()?.metrics ?? null,
      getSockets: () => viewportRef.current?.getCurrentBuild()?.sockets ?? [],
    };
    return () => {
      delete window.__vcWeaponStudio;
    };
  }, [gpuBackend, handleCameraPreset, onChangeSpec, selectArchetype]);

  const showExportToast = (msg: string) => {
    setExportStatus(msg);
    window.setTimeout(() => {
      setExportStatus((cur) => (cur === msg ? null : cur));
    }, 3500);
  };

  const handleExportGLB = async () => {
    const activeBuild = viewportRef.current?.getCurrentBuild();
    if (!activeBuild || exporting) return;
    setExporting(true);
    try {
      const buffer = await exportWeaponGLB(activeBuild, spec, exportOptions);
      const assetName = getUE5AssetName(spec, exportOptions);
      const filename = `${assetName}.glb`;
      triggerFileDownload(new Blob([buffer], { type: 'model/gltf-binary' }), filename);
      const kb = Math.max(1, Math.round(buffer.byteLength / 1024));
      showExportToast(`Exported ${filename} (${kb} KB)`);
    } catch (err) {
      showExportToast(`GLB export failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
    } finally {
      setExporting(false);
    }
  };

  const handleExportOBJ = () => {
    const activeBuild = viewportRef.current?.getCurrentBuild();
    if (!activeBuild) return;
    const obj = exportWeaponOBJ(activeBuild, spec, exportOptions);
    const filename = `${getUE5AssetName(spec, exportOptions)}.obj`;
    triggerFileDownload(new Blob([obj], { type: 'text/plain;charset=utf-8' }), filename);
    const kb = Math.max(1, Math.round(obj.length / 1024));
    showExportToast(`Exported ${filename} (${kb} KB)`);
  };

  const handleExportManifest = () => {
    const activeBuild = viewportRef.current?.getCurrentBuild();
    if (!activeBuild) return;
    const manifest = buildUE5Manifest(activeBuild, spec, exportOptions);
    const filename = `${manifest.assetName}_UE5_Manifest.json`;
    triggerFileDownload(
      new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' }),
      filename
    );
    showExportToast(`Exported ${filename}`);
  };

  const handleExportPython = () => {
    const activeBuild = viewportRef.current?.getCurrentBuild();
    if (!activeBuild) return;
    const script = buildUE5PythonImportScript(activeBuild, spec, exportOptions);
    const filename = `ue5_import_${getUE5AssetName(spec, exportOptions)}.py`;
    triggerFileDownload(new Blob([script], { type: 'text/x-python;charset=utf-8' }), filename);
    showExportToast(`Exported ${filename}`);
  };

  const pythonScriptPreview = useMemo(() => {
    if (!build) return '';
    return buildUE5PythonImportScript(build, spec, exportOptions);
  }, [build, spec, exportOptions]);

  const handleCopyPython = () => {
    if (!pythonScriptPreview) return;
    void navigator.clipboard?.writeText(pythonScriptPreview);
    setCopiedScript(true);
    setTimeout(() => setCopiedScript(false), 1800);
  };

  const isFirearm = categoryForArchetype(spec.archetype) === 'firearm';
  const isHandgun = spec.archetype === 'pistol' || spec.archetype === 'revolver';
  const isRevolver = spec.archetype === 'revolver';
  const isShotgun = spec.archetype === 'shotgun';
  const isLongHaft = spec.archetype === 'battle-axe' || spec.archetype === 'war-hammer';
  const nextSeed = () => Math.floor(Math.random() * 2147483647);
  const assetNamePreview = getUE5AssetName(spec, exportOptions);
  const isDarkViewport = mood !== 'studio';

  return (
    <div className="weapon-workspace">
      {/* LEFT CONTROL SIDEBAR */}
      <aside className="weapon-sidebar" aria-label="UE5 Weapon Forge Controls">
        {/* Top identity + category + seed bar */}
        <div className="weapon-sidebar-header">
          <div className="weapon-cat-tabs" role="tablist" aria-label="Weapon category">
            <button
              type="button"
              role="tab"
              aria-selected={isFirearm}
              className={`weapon-cat-btn ${isFirearm ? 'active' : ''}`}
              onClick={() => selectCategory('firearm')}
            >
              <Crosshair size={13} />
              <span>Firearms</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={!isFirearm}
              className={`weapon-cat-btn ${!isFirearm ? 'active' : ''}`}
              onClick={() => selectCategory('melee')}
            >
              <Swords size={13} />
              <span>Melee</span>
            </button>
          </div>

          <div className="weapon-field-row">
            <label className="weapon-field flex-1">
              <span>Archetype</span>
              <select
                aria-label="Weapon archetype"
                value={spec.archetype}
                onChange={(e) => selectArchetype(e.target.value as WeaponArchetype)}
              >
                {(isFirearm ? FIREARM_ARCHETYPES : MELEE_ARCHETYPES).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="weapon-field w-seed">
              <span>Seed</span>
              <input
                aria-label="Weapon seed"
                type="number"
                min={0}
                max={2147483647}
                value={spec.seed}
                onChange={(e) => updateSpec('seed', Math.max(0, Number(e.target.value) || 0))}
              />
            </label>
          </div>

          <div className="weapon-seed-actions">
            <button
              type="button"
              className="weapon-mini-btn"
              onClick={() => onChangeSpec(randomizeWeaponSpec(spec, nextSeed(), true))}
              title="Randomize parts, proportions & finish for this archetype"
            >
              <Dices size={13} />
              <span>Randomize Parts</span>
            </button>
            <button
              type="button"
              className="weapon-mini-btn"
              onClick={() => onChangeSpec(randomizeWeaponSpec(spec, nextSeed(), false))}
              title="Roll any random weapon archetype & build"
            >
              <Shuffle size={13} />
              <span>Surprise Me</span>
            </button>
          </div>

          {/* Section navigation tabs */}
          <div className="weapon-section-tabs" role="tablist" aria-label="Weapon inspector tabs">
            <button
              type="button"
              role="tab"
              aria-selected={sidebarTab === 'build'}
              className={`weapon-sec-tab ${sidebarTab === 'build' ? 'active' : ''}`}
              onClick={() => setSidebarTab('build')}
            >
              <Wrench size={12} />
              <span>Modular</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sidebarTab === 'materials'}
              className={`weapon-sec-tab ${sidebarTab === 'materials' ? 'active' : ''}`}
              onClick={() => setSidebarTab('materials')}
            >
              <Sparkles size={12} />
              <span>PBR Finish</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sidebarTab === 'ue5'}
              className={`weapon-sec-tab ${sidebarTab === 'ue5' ? 'active' : ''}`}
              onClick={() => setSidebarTab('ue5')}
            >
              <Package size={12} />
              <span>UE5 Pipeline</span>
            </button>
          </div>
        </div>

        {/* Scrollable tab body */}
        <div className="weapon-sidebar-body">
          {sidebarTab === 'build' && (
            <>
              {isFirearm ? (
                <div className="weapon-card">
                  <div className="weapon-card-title">Firearm Modules</div>

                  <label className="weapon-slider-field">
                    <div className="weapon-slider-head">
                      <span>Barrel Length</span>
                      <strong>{spec.barrelLengthCm} cm</strong>
                    </div>
                    <input
                      type="range"
                      min={isHandgun ? 10 : 18}
                      max={isHandgun ? 26 : 80}
                      step={1}
                      value={spec.barrelLengthCm}
                      onChange={(e) => updateSpec('barrelLengthCm', Number(e.target.value))}
                    />
                  </label>

                  <div className="weapon-grid-2">
                    <label className="weapon-field">
                      <span>Barrel Profile</span>
                      <select
                        value={spec.barrelProfile}
                        onChange={(e) => updateSpec('barrelProfile', e.target.value as BarrelProfile)}
                      >
                        <option value="standard">Standard</option>
                        <option value="fluted">Fluted Match</option>
                        <option value="heavy">Heavy Bull</option>
                        <option value="shrouded">Cooling Shroud</option>
                        <option value="rail">Twin Railgun</option>
                      </select>
                    </label>

                    <label className="weapon-field">
                      <span>Muzzle Device</span>
                      <select
                        value={spec.muzzle}
                        onChange={(e) => updateSpec('muzzle', e.target.value as MuzzleDevice)}
                      >
                        <option value="none">Bare Crown</option>
                        <option value="flash-hider">Flash Hider</option>
                        <option value="compensator">Compensator</option>
                        <option value="brake">Heavy Brake</option>
                        <option value="suppressor">Suppressor</option>
                      </select>
                    </label>

                    {!isHandgun && (
                      <label className="weapon-field">
                        <span>Receiver</span>
                        <select
                          value={spec.receiverStyle}
                          onChange={(e) => updateSpec('receiverStyle', e.target.value as ReceiverStyle)}
                        >
                          <option value="milspec">Mil-Spec Billet</option>
                          <option value="bullpup">Bullpup Layout</option>
                          <option value="stamped">Stamped AK</option>
                          <option value="futuristic">Sci-Fi Shroud</option>
                          <option value="compact">Compact</option>
                        </select>
                      </label>
                    )}

                    {!isHandgun && (
                      <label className="weapon-field">
                        <span>Handguard</span>
                        <select
                          value={spec.handguard}
                          onChange={(e) => updateSpec('handguard', e.target.value as HandguardStyle)}
                        >
                          <option value="mlok">M-LOK Rail</option>
                          <option value="quad-rail">Quad Picatinny</option>
                          <option value="ventilated">Ventilated</option>
                          <option value="polymer">Tactical Polymer</option>
                          <option value="wood">Oiled Wood</option>
                        </select>
                      </label>
                    )}

                    {!isHandgun && (
                      <label className="weapon-field">
                        <span>Buttstock</span>
                        <select
                          value={spec.stock}
                          onChange={(e) => updateSpec('stock', e.target.value as StockStyle)}
                        >
                          <option value="collapsible">Collapsible Crane</option>
                          <option value="fixed">Fixed Rifle</option>
                          <option value="skeleton">Skeleton Strut</option>
                          <option value="folding">Side-Folding</option>
                          <option value="none">No Stock</option>
                        </select>
                      </label>
                    )}

                    {!isRevolver && !isShotgun && (
                      <label className="weapon-field">
                        <span>Magazine</span>
                        <select
                          value={spec.magazine}
                          onChange={(e) => updateSpec('magazine', e.target.value as MagazineStyle)}
                        >
                          <option value="standard">Standard Box</option>
                          <option value="curved">Curved Banana</option>
                          <option value="extended">Extended Stick</option>
                          {!isHandgun && <option value="drum">High-Cap Drum</option>}
                          {!isHandgun && <option value="energy-cell">Plasma Cell</option>}
                        </select>
                      </label>
                    )}

                    <label className="weapon-field">
                      <span>Optic / Sight</span>
                      <select
                        value={spec.optic}
                        onChange={(e) => updateSpec('optic', e.target.value as OpticStyle)}
                      >
                        <option value="iron">Iron Sights</option>
                        <option value="red-dot">Red Dot Reflex</option>
                        {!isHandgun && <option value="holo">Holographic</option>}
                        {!isHandgun && <option value="acog">4x Prism ACOG</option>}
                        {!isHandgun && <option value="sniper-scope">Sniper Scope</option>}
                      </select>
                    </label>

                    {!isRevolver && (
                      <label className="weapon-field">
                        <span>Underbarrel</span>
                        <select
                          value={spec.underbarrel}
                          onChange={(e) => updateSpec('underbarrel', e.target.value as UnderbarrelStyle)}
                        >
                          <option value="none">None</option>
                          <option value="laser">Tactical Laser</option>
                          {!isHandgun && <option value="vertical-grip">Vertical Grip</option>}
                          {!isHandgun && <option value="angled-grip">Angled Foregrip</option>}
                          {!isHandgun && <option value="grenade-launcher">40mm Launcher</option>}
                          {!isHandgun && <option value="bipod">Deployed Bipod</option>}
                        </select>
                      </label>
                    )}
                  </div>
                </div>
              ) : (
                <div className="weapon-card">
                  <div className="weapon-card-title">Melee Forging Parameters</div>

                  <label className="weapon-slider-field">
                    <div className="weapon-slider-head">
                      <span>{isLongHaft ? 'Head Scale' : 'Blade Length'}</span>
                      <strong>{spec.bladeLengthCm} cm</strong>
                    </div>
                    <input
                      type="range"
                      min={spec.archetype === 'combat-knife' ? 14 : 30}
                      max={spec.archetype === 'combat-knife' ? 34 : 115}
                      step={1}
                      value={spec.bladeLengthCm}
                      onChange={(e) => updateSpec('bladeLengthCm', Number(e.target.value))}
                    />
                  </label>

                  <label className="weapon-slider-field">
                    <div className="weapon-slider-head">
                      <span>{isLongHaft ? 'Head Span' : 'Blade Width'}</span>
                      <strong>{spec.bladeWidthCm} cm</strong>
                    </div>
                    <input
                      type="range"
                      min={2.5}
                      max={12}
                      step={0.2}
                      value={spec.bladeWidthCm}
                      onChange={(e) => updateSpec('bladeWidthCm', Number(e.target.value))}
                    />
                  </label>

                  <label className="weapon-slider-field">
                    <div className="weapon-slider-head">
                      <span>{isLongHaft ? 'Haft Length' : 'Grip Length'}</span>
                      <strong>{spec.gripLengthCm} cm</strong>
                    </div>
                    <input
                      type="range"
                      min={spec.archetype === 'combat-knife' ? 11 : isLongHaft ? 48 : 16}
                      max={spec.archetype === 'combat-knife' ? 18 : isLongHaft ? 90 : 38}
                      step={1}
                      value={spec.gripLengthCm}
                      onChange={(e) => updateSpec('gripLengthCm', Number(e.target.value))}
                    />
                  </label>

                  <div className="weapon-grid-2">
                    <label className="weapon-field">
                      <span>{isLongHaft ? 'Head Style' : 'Blade Profile'}</span>
                      <select
                        value={spec.bladeProfile}
                        onChange={(e) => updateSpec('bladeProfile', e.target.value as BladeProfile)}
                      >
                        <option value="straight">{isLongHaft ? 'Single Bit / Spike' : 'Straight Double-Edge'}</option>
                        {!isLongHaft && <option value="katana">Curved Katana</option>}
                        {!isLongHaft && <option value="broadsword">Tapered Broadsword</option>}
                        {!isLongHaft && <option value="serrated">Serrated Tactical</option>}
                        {isLongHaft && <option value="double-bit">Double-Bit / Twin Face</option>}
                        <option value="energy-split">Sci-Fi Plasma / Rocket</option>
                      </select>
                    </label>

                    {!isLongHaft && (
                      <label className="weapon-field">
                        <span>Crossguard</span>
                        <select
                          value={spec.guardStyle}
                          onChange={(e) => updateSpec('guardStyle', e.target.value as GuardStyle)}
                        >
                          <option value="cross">Classic Crossguard</option>
                          <option value="tsuba">Katana Tsuba Disc</option>
                          <option value="swept">Swept Wing Guard</option>
                          <option value="knuckle">Tactical Knuckle Bow</option>
                          <option value="minimal">Minimal Bolster</option>
                        </select>
                      </label>
                    )}

                    <label className="weapon-field">
                      <span>Grip Wrap</span>
                      <select
                        value={spec.gripStyle}
                        onChange={(e) => updateSpec('gripStyle', e.target.value as GripStyle)}
                      >
                        <option value="leather">Stitched Leather</option>
                        <option value="cord-wrap">Tsuka Cord Wrap</option>
                        <option value="polymer-ribbed">Tactical Polymer</option>
                        <option value="wood">Carved Hardwood</option>
                        <option value="tech-spine">Cyber Tech Spine</option>
                      </select>
                    </label>

                    <label className="weapon-field">
                      <span>Pommel</span>
                      <select
                        value={spec.pommelStyle}
                        onChange={(e) => updateSpec('pommelStyle', e.target.value as PommelStyle)}
                      >
                        <option value="wheel">Classic Wheel</option>
                        <option value="spiked">Skullcrusher Spike</option>
                        <option value="ring">Tactical Finger Ring</option>
                        <option value="hex-tech">Hex Energy Cell</option>
                        <option value="counterweight">Tapered Counterweight</option>
                      </select>
                    </label>
                  </div>

                  {!isLongHaft && (
                    <label className="weapon-check">
                      <input
                        type="checkbox"
                        checked={spec.fuller}
                        onChange={(e) => updateSpec('fuller', e.target.checked)}
                      />
                      <span>Machined Fuller (Blood Groove)</span>
                    </label>
                  )}
                </div>
              )}

              {/* Modular Sub-Meshes Overview */}
              {build && (
                <div className="weapon-card">
                  <div className="weapon-card-title">
                    <span>Modular Sub-Meshes ({build.partInfos.length})</span>
                    <button
                      type="button"
                      className={`weapon-inline-pill ${exploded ? 'active' : ''}`}
                      onClick={() => setExploded((v) => !v)}
                    >
                      {exploded ? 'Assemble' : 'Explode View'}
                    </button>
                  </div>
                  <div className="weapon-part-list">
                    {build.partInfos.map((p) => (
                      <div key={p.name} className="weapon-part-row">
                        <div className="weapon-part-left">
                          <code>{p.name}</code>
                          {p.animatable && <span className="weapon-anim-tag">RIG</span>}
                        </div>
                        <span className="weapon-part-tris">{p.triangles.toLocaleString()} tris</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {sidebarTab === 'materials' && (
            <>
              <div className="weapon-card">
                <div className="weapon-card-title">Procedural PBR Finish</div>
                <div className="weapon-finish-grid">
                  {WEAPON_FINISHES.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      className={`weapon-finish-btn ${spec.finish === f.id ? 'active' : ''}`}
                      onClick={() => updateSpec('finish', f.id)}
                    >
                      <span className="weapon-swatch" style={{ background: f.swatch }} />
                      <span>{f.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="weapon-card">
                <div className="weapon-card-title">Surface Wear & Emissives</div>
                <label className="weapon-slider-field">
                  <div className="weapon-slider-head">
                    <span>Edge Wear & Scratches</span>
                    <strong>{spec.wear}%</strong>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={2}
                    value={spec.wear}
                    onChange={(e) => updateSpec('wear', Number(e.target.value))}
                  />
                </label>

                <label className="weapon-slider-field">
                  <div className="weapon-slider-head">
                    <span>Emissive Glow Intensity</span>
                    <strong>{spec.emissiveStrength.toFixed(2)}×</strong>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={2}
                    step={0.05}
                    value={spec.emissiveStrength}
                    onChange={(e) => updateSpec('emissiveStrength', Number(e.target.value))}
                  />
                </label>

                <div className="weapon-grid-2">
                  <label className="weapon-field">
                    <span>Accent Trim</span>
                    <div className="weapon-color-wrap">
                      <input
                        type="color"
                        value={spec.accentColor}
                        onChange={(e) => updateSpec('accentColor', e.target.value)}
                      />
                      <code>{spec.accentColor}</code>
                    </div>
                  </label>
                  <label className="weapon-field">
                    <span>Emissive Core</span>
                    <div className="weapon-color-wrap">
                      <input
                        type="color"
                        value={spec.emissiveColor}
                        onChange={(e) => updateSpec('emissiveColor', e.target.value)}
                      />
                      <code>{spec.emissiveColor}</code>
                    </div>
                  </label>
                </div>
              </div>

              {build && (
                <div className="weapon-card">
                  <div className="weapon-card-title">UE5 Material Slots ({build.materialSlots.length})</div>
                  <div className="weapon-slot-chips">
                    {build.materialSlots.map((slot) => (
                      <code key={slot} className="weapon-slot-chip">
                        {slot}
                      </code>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {sidebarTab === 'ue5' && (
            <>
              <div className="weapon-card">
                <div className="weapon-card-title">UE5 Asset Naming & Transform</div>
                <div className="weapon-grid-2">
                  <label className="weapon-field">
                    <span>UE5 Prefix</span>
                    <select
                      value={exportOptions.assetPrefix}
                      onChange={(e) => setExportOptions((o) => ({ ...o, assetPrefix: e.target.value }))}
                    >
                      <option value="SM_WPN">SM_WPN (StaticMesh)</option>
                      <option value="SK_WPN">SK_WPN (SkeletalMesh)</option>
                      <option value="WPN">WPN (Custom)</option>
                    </select>
                  </label>
                  <label className="weapon-field">
                    <span>Asset Name</span>
                    <input
                      type="text"
                      value={spec.name}
                      onChange={(e) => updateSpec('name', e.target.value)}
                    />
                  </label>
                </div>

                <div className="weapon-asset-preview">
                  <span>Output:</span>
                  <code>{assetNamePreview}.glb</code>
                </div>

                <div className="weapon-grid-2">
                  <label className="weapon-field">
                    <span>Pivot / Origin</span>
                    <select
                      value={spec.pivotMode}
                      onChange={(e) => updateSpec('pivotMode', e.target.value as WeaponSpec['pivotMode'])}
                    >
                      <option value="grip-origin">Grip Palm (0,0,0)</option>
                      <option value="center-of-mass">Center of Mass</option>
                      <option value="bottom-center">Bottom Center</option>
                    </select>
                  </label>

                  <label className="weapon-field">
                    <span>Geometry LOD</span>
                    <select
                      value={spec.lod}
                      onChange={(e) => updateSpec('lod', Number(e.target.value) as WeaponLODLevel)}
                    >
                      <option value={0}>LOD0 · Hero FPS</option>
                      <option value={1}>LOD1 · 3rd Person</option>
                      <option value={2}>LOD2 · World Pickup</option>
                    </select>
                  </label>

                  <label className="weapon-field">
                    <span>Export Scale</span>
                    <select
                      value={exportOptions.scaleMode}
                      onChange={(e) =>
                        setExportOptions((o) => ({ ...o, scaleMode: e.target.value as UE5ExportOptions['scaleMode'] }))
                      }
                    >
                      <option value="meters-gltf">glTF Meters (UE5 Auto)</option>
                      <option value="centimeters-ue5">UE5 Native cm (×100)</option>
                    </select>
                  </label>

                  <label className="weapon-field">
                    <span>Axis Convention</span>
                    <select
                      value={exportOptions.axisConvention}
                      onChange={(e) =>
                        setExportOptions((o) => ({
                          ...o,
                          axisConvention: e.target.value as UE5ExportOptions['axisConvention'],
                        }))
                      }
                    >
                      <option value="gltf-ue5-interchange">UE5 glTF Interchange</option>
                      <option value="ue5-native-z-up">Raw Z-Up (+X Fwd)</option>
                    </select>
                  </label>
                </div>

                <div className="weapon-check-group">
                  <label className="weapon-check">
                    <input
                      type="checkbox"
                      checked={exportOptions.modularHierarchy}
                      onChange={(e) => setExportOptions((o) => ({ ...o, modularHierarchy: e.target.checked }))}
                    />
                    <span>Separate Animatable Sub-Meshes (Bolt, Mag, Trigger)</span>
                  </label>
                  <label className="weapon-check">
                    <input
                      type="checkbox"
                      checked={exportOptions.includeSockets}
                      onChange={(e) => setExportOptions((o) => ({ ...o, includeSockets: e.target.checked }))}
                    />
                    <span>Embed SOCKET_* Empty Nodes in GLB</span>
                  </label>
                  <label className="weapon-check">
                    <input
                      type="checkbox"
                      checked={exportOptions.includeCollisions}
                      onChange={(e) => setExportOptions((o) => ({ ...o, includeCollisions: e.target.checked }))}
                    />
                    <span>Include UBX_* Simple Collision Hulls</span>
                  </label>
                </div>
              </div>

              {/* Live UE5 Socket Transform Table */}
              {build && (
                <div className="weapon-card">
                  <div className="weapon-card-title">
                    <span>UE5 Sockets (cm · +X Fwd, +Z Up)</span>
                  </div>
                  <div className="weapon-socket-table">
                    {build.sockets.map((s) => {
                      const [ux, uy, uz] = threeToUE5Cm(s.position);
                      return (
                        <div key={s.name} className="weapon-socket-row">
                          <span className="weapon-socket-dot" style={{ background: s.color }} />
                          <code>{s.name}</code>
                          <span className="weapon-socket-coords">
                            {ux}, {uy}, {uz}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Python Editor Import Script Preview */}
              <div className="weapon-card">
                <div className="weapon-card-title">
                  <span>UE5 Editor Python Auto-Importer</span>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button
                      type="button"
                      className="weapon-inline-pill"
                      onClick={() => setShowScriptPreview((v) => !v)}
                    >
                      <Code2 size={11} />
                      <span>{showScriptPreview ? 'Hide' : 'Inspect'}</span>
                    </button>
                    <button type="button" className="weapon-inline-pill" onClick={handleCopyPython}>
                      {copiedScript ? <Check size={11} /> : <Copy size={11} />}
                      <span>{copiedScript ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                </div>
                <p className="weapon-help-text">
                  Imports <code>{assetNamePreview}.glb</code> via UE5 Interchange and automatically registers all{' '}
                  {build?.sockets.length ?? 0} <code>StaticMeshSocket</code> transforms.
                </p>
                {showScriptPreview && (
                  <pre className="weapon-code-preview">{pythonScriptPreview}</pre>
                )}
              </div>
            </>
          )}
        </div>

        {/* Pinned Bottom Export Bar */}
        <div className="weapon-export-footer">
          {exportStatus && <div className="weapon-export-toast">{exportStatus}</div>}
          <button
            type="button"
            className="weapon-export-primary"
            disabled={exporting || !build}
            onClick={handleExportGLB}
          >
            <Download size={14} />
            <span>{exporting ? 'Exporting GLB…' : 'Export .GLB for Unreal Engine 5'}</span>
          </button>
          <div className="weapon-export-secondary-row">
            <button type="button" className="weapon-export-sec-btn" onClick={handleExportOBJ} title="Export Wavefront OBJ mesh">
              <Box size={12} />
              <span>.OBJ</span>
            </button>
            <button type="button" className="weapon-export-sec-btn" onClick={handleExportManifest} title="Export UE5 sockets & metadata JSON">
              <FileJson size={12} />
              <span>UE5 JSON</span>
            </button>
            <button type="button" className="weapon-export-sec-btn" onClick={handleExportPython} title="Download Unreal Engine 5 Editor Python auto-import script">
              <FileCode2 size={12} />
              <span>UE5 .PY</span>
            </button>
          </div>
        </div>
      </aside>

      {/* RIGHT 3D WEAPON VIEWPORT */}
      <div className={`weapon-viewport-pane ${isDarkViewport ? 'dark-theme' : ''}`}>
        <div ref={viewportHostRef} className="canvas-host" />

        {/* Projected 3D UE5 Socket Callout Labels */}
        {showSockets && socketBadges.length > 0 && (
          <div className="socket-labels-layer" aria-hidden="true">
            {socketBadges
              .filter((b) => b.visible)
              .map((b) => (
                <div
                  key={b.name}
                  className="socket-callout"
                  style={{ left: b.x, top: b.y }}
                >
                  <span className="socket-callout-dot" style={{ background: b.color }} />
                  <span>{b.name}</span>
                </div>
              ))}
          </div>
        )}

        {/* Top Viewport HUD */}
        <div className="viewport-header">
          <div className="view-badge">
            <span className="view-dot" style={{ background: '#10b981' }} />
            <span className="view-badge-title">UE5 WEAPON FORGE</span>
            <span className="view-badge-sub">
              {build
                ? `${build.metrics.lengthCm} × ${build.metrics.heightCm} × ${build.metrics.widthCm} cm · +X Fwd`
                : 'Procedural PBR Weapon Studio'}
            </span>
          </div>

          <div className="right-status-pills" style={{ pointerEvents: 'auto' }}>
            <div className="weapon-cam-bar" role="group" aria-label="Camera presets">
              {(
                [
                  ['hero', '3/4'],
                  ['side', 'Side'],
                  ['top', 'Top'],
                  ['fps', 'FPS View'],
                  ['ads', 'ADS'],
                  ['closeup', 'Detail'],
                ] as [WeaponCameraPreset, string][]
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`weapon-cam-btn ${cameraPreset === id ? 'active' : ''}`}
                  onClick={() => handleCameraPreset(id)}
                >
                  {label}
                </button>
              ))}
            </div>

            {gpuBackend && (
              <div className={`status-pill ${gpuBackend === 'WebGPU' ? 'webgpu' : 'webgl'}`}>
                <span className="status-dot" />
                {gpuBackend}
              </div>
            )}
          </div>
        </div>

        {/* Floating Bottom Studio Dock */}
        <div className="bottom-dock" role="toolbar" aria-label="Weapon Viewport Controls">
          <button
            type="button"
            className={`dock-btn ${mood === 'studio' ? 'active' : ''}`}
            onClick={() => setMood('studio')}
            title="Clean minimalist bright studio lighting"
          >
            <Sun size={13} />
            <span>Studio</span>
          </button>
          <button
            type="button"
            className={`dock-btn ${mood === 'tactical' ? 'active' : ''}`}
            onClick={() => setMood('tactical')}
            title="Dark gunsmith slate lighting with cyan rim"
          >
            <Moon size={13} />
            <span>Tactical</span>
          </button>
          <button
            type="button"
            className={`dock-btn ${mood === 'forge' ? 'active' : ''}`}
            onClick={() => setMood('forge')}
            title="Warm forge golden-hour rim lighting"
          >
            <Flame size={13} />
            <span>Forge</span>
          </button>

          <div className="dock-sep" />

          <button
            type="button"
            className={`dock-btn ${showSockets ? 'active' : ''}`}
            onClick={() => setShowSockets((v) => !v)}
            title="Toggle Unreal Engine 5 SOCKET_* gizmos & labels"
          >
            <Crosshair size={13} />
            <span>Sockets</span>
          </button>
          <button
            type="button"
            className={`dock-btn ${showCollisions ? 'active' : ''}`}
            onClick={() => setShowCollisions((v) => !v)}
            title="Toggle UBX_* UE5 simple collision hulls"
          >
            <Shield size={13} />
            <span>Collision</span>
          </button>
          <button
            type="button"
            className={`dock-btn ${exploded ? 'active' : ''}`}
            onClick={() => setExploded((v) => !v)}
            title="Explode modular animatable sub-meshes"
          >
            <Layers size={13} />
            <span>Explode</span>
          </button>
          <button
            type="button"
            className={`dock-btn ${showWireframe ? 'active' : ''}`}
            onClick={() => setShowWireframe((v) => !v)}
            title="Toggle triangle topology wireframe"
          >
            <Sliders size={13} />
            <span>Wire</span>
          </button>
          <button
            type="button"
            className={`dock-btn ${showGrid ? 'active' : ''}`}
            onClick={() => setShowGrid((v) => !v)}
            title="Toggle 10cm UE5 workbench scale grid"
          >
            <Grid3x3 size={13} />
            <span>Grid</span>
          </button>
          <button
            type="button"
            className={`dock-btn ${turntable ? 'active' : ''}`}
            onClick={onToggleTurntable}
            title="Auto-rotate weapon on turntable"
          >
            <RotateCw size={13} />
            <span>Spin</span>
          </button>

          <div className="dock-sep" />

          {([0, 1, 2] as WeaponLODLevel[]).map((lvl) => (
            <button
              key={lvl}
              type="button"
              className={`dock-btn ${spec.lod === lvl ? 'active' : ''}`}
              onClick={() => updateSpec('lod', lvl)}
              title={`Preview & export LOD${lvl} geometry detail`}
            >
              <Eye size={12} />
              <span>LOD{lvl}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
