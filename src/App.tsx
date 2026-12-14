import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three/webgpu';
import {
  DEFAULT_STUDIO_OPTIONS,
  DragPreviewInfo,
  FaceDir,
  LightingKey,
  MassingFace,
  MassingState,
  SplitAxis,
  StudioOptions,
  StyleKey,
  ToolMode,
  WeatherKey,
} from './core/types';
import {
  applyExtrude,
  applyInsetFace,
  applySplitFace,
  computeExposedFaces,
  computeStateBounds,
  createMassingFromBoxes,
} from './core/massingEngine';
import { dirLabel } from './core/math2d';
import { MassingViewport } from './viewports/MassingViewport';
import {
  GPUBackendKind,
  ProjectedSocketBadge,
  StudioLoadSnapshot,
  WebGPUStudioViewport,
} from './viewports/WebGPUStudioViewport';
import { CameraSyncManager } from './viewports/CameraSync';
import { SplitPane } from './components/SplitPane';
import { AppMode, TopBar } from './components/TopBar';
import { MassingToolbar } from './components/MassingToolbar';
import { RightControls } from './components/RightControls';
import { StudioInspector } from './components/StudioInspector';
import { LoadingOverlay } from './components/LoadingOverlay';
import { ContactCard } from './components/ContactCard';
import { WeaponSidebar, WeaponViewportOverlay } from './components/WeaponModeView';
import { PROJECT_CONFIG, createProjectDriver } from './project/index';
import { GeneratorPanel } from './components/GeneratorPanel';
import { massingForSpec, type BuildingSpec, hasSeating } from './project/procedural';
import {
  DEFAULT_STREET_PARAMS,
  computeStreetSummaryMetrics,
  createStreetSpec,
  getStreetBuildingWorldBounds,
  massingForStreet,
  type StreetBuildingSlot,
  type StreetParams,
  type StreetSpec,
} from './project/street';
import { UrbanMapCanvas } from './components/UrbanMapCanvas';
import {
  computeSettlementMetrics,
  DEFAULT_SETTLEMENT_PARAMS,
  sampleRiverCenterZ,
  type SettlementParams,
  type SettlementParcel,
  type SettlementSpec,
} from './settlement/types';
import { createSettlementSpec } from './settlement/layout';
import { defaultSpecForArchetype, WEAPON_PRESETS } from './weapons/generator';
import type {
  WeaponArchetype,
  WeaponBuildResult,
  WeaponCameraPreset,
  WeaponLightingMood,
  WeaponLODLevel,
  WeaponSpec,
} from './weapons/types';

interface HistoryState {
  past: MassingState[];
  present: MassingState;
  future: MassingState[];
}

function findPrimaryFaceId(state: MassingState): string | null {
  const faces = computeExposedFaces(state).filter((f) => !f.locked);
  const tops = faces.filter((f) => f.dir === '+y');
  if (tops.length > 0) {
    tops.sort((a, b) => b.plane - a.plane);
    return tops[0].id;
  }
  return faces[0]?.id ?? null;
}

declare global {
  interface Window {
    __vcStudio?: {
      isReady: () => boolean;
      setCamera: (pos: [number, number, number], target: [number, number, number]) => void;
      getCamera: () => { pos: [number, number, number]; target: [number, number, number] };
      selectPreset: (id: string) => void;
      selectStyle: (id: StyleKey) => void;
      selectLighting: (id: LightingKey) => void;
      selectWeather: (id: WeatherKey) => void;
      setPostFX: (enabled: boolean) => void;
      setCaptureMode: (enabled: boolean) => void;
      setToggleA: (enabled: boolean) => void;
      setToggleB: (enabled: boolean) => void;
      selectFaceByDir: (
        dir: FaceDir,
        mode?: 'largest' | 'highest' | 'lowest' | 'smallest' | 'center-lower',
        index?: number
      ) => boolean;
      previewExtrude: (delta: number, isSetback?: boolean) => void;
      commitExtrude: (delta: number, isSetback?: boolean) => void;
      splitSelected: (axis?: SplitAxis, ratio?: number) => void;
      insetSelected: () => void;
      resetCamera: () => void;
      getPresets: () => string[];
      getBounds: () => { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number };
      generateStreet: (params: Partial<StreetParams>, styleOverride?: StyleKey) => StreetSpec;
      getStreet: () => StreetSpec | undefined;
      generateSettlement: (params: Partial<SettlementParams>, styleOverride?: StyleKey) => SettlementSpec;
      getSettlement: () => SettlementSpec | undefined;
      setAppMode: (mode: AppMode) => void;
    };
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

function getInitialAppMode(): AppMode {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    if (params.get('mode') === 'weapons') return 'weapons';
  }
  return 'architecture';
}

export const App: React.FC = () => {
  const config = PROJECT_CONFIG;
  const initialStreet = useMemo(() => createStreetSpec(DEFAULT_STREET_PARAMS, 'style-a'), []);
  const initialMassing = useMemo(
    () => createMassingFromBoxes(massingForStreet(initialStreet)),
    [initialStreet]
  );

  const [appMode, setAppMode] = useState<AppMode>(getInitialAppMode);
  const [weaponSpec, setWeaponSpec] = useState<WeaponSpec>(() => ({ ...WEAPON_PRESETS[0].spec }));
  const [activeWeaponPreset, setActiveWeaponPreset] = useState<string | null>(WEAPON_PRESETS[0].id);
  const [weaponBuild, setWeaponBuild] = useState<WeaponBuildResult | null>(null);
  const [weaponMood, setWeaponMood] = useState<WeaponLightingMood>('studio');
  const [weaponCameraPreset, setWeaponCameraPreset] = useState<WeaponCameraPreset>('hero');
  const [weaponShowSockets, setWeaponShowSockets] = useState<boolean>(true);
  const [weaponShowCollisions, setWeaponShowCollisions] = useState<boolean>(false);
  const [weaponShowGrid, setWeaponShowGrid] = useState<boolean>(true);
  const [weaponShowWireframe, setWeaponShowWireframe] = useState<boolean>(false);
  const [weaponShowTarget, setWeaponShowTarget] = useState<boolean>(true);
  const [weaponExploded, setWeaponExploded] = useState<boolean>(false);
  const [weaponTurntable, setWeaponTurntable] = useState<boolean>(false);
  const [weaponSocketBadges, setWeaponSocketBadges] = useState<ProjectedSocketBadge[]>([]);

  const [history, setHistory] = useState<HistoryState>(() => ({
    past: [],
    present: initialMassing,
    future: [],
  }));
  const [selectedFaceId, setSelectedFaceId] = useState<string | null>(() => findPrimaryFaceId(initialMassing));
  const [hoveredFace, setHoveredFace] = useState<MassingFace | null>(null);
  const [dragInfo, setDragInfo] = useState<DragPreviewInfo | null>(null);
  const [activePreset, setActivePreset] = useState<string | null>(null);

  const [toolMode, setToolMode] = useState<ToolMode>('extrude');
  const [splitAxis, setSplitAxis] = useState<SplitAxis>('auto');
  const [floorSnap, setFloorSnap] = useState<boolean>(true);

  const [style, setStyle] = useState<StyleKey>('style-a');
  const [spec, setSpec] = useState<BuildingSpec | undefined>();
  const [streetSpec, setStreetSpec] = useState<StreetSpec | undefined>(initialStreet);
  const [settlementSpec, setSettlementSpec] = useState<SettlementSpec | undefined>();
  const [selectedStreetBuildingId, setSelectedStreetBuildingId] = useState<string | null>(null);
  const [selectedParcelId, setSelectedParcelId] = useState<string | null>(null);
  const [lighting, setLighting] = useState<LightingKey>(config.defaultLighting);
  const [weather, setWeather] = useState<WeatherKey>('clear');
  const [toggleA, setToggleA] = useState<boolean>(config.toggleA.defaultValue);
  const [toggleB, setToggleB] = useState<boolean>(config.toggleB.defaultValue);
  const [postFX, setPostFX] = useState<boolean>(true);
  const [studioOptions, setStudioOptions] = useState<StudioOptions>(DEFAULT_STUDIO_OPTIONS);
  const [cameraSync, setCameraSync] = useState<boolean>(true);
  const [leftPaneCollapsed, setLeftPaneCollapsed] = useState<boolean>(true);
  const [gpuBackend, setGpuBackend] = useState<GPUBackendKind | null>(null);
  const [gpuError, setGpuError] = useState(false);
  const [massingReady, setMassingReady] = useState<boolean>(false);
  const [loadSnapshot, setLoadSnapshot] = useState<StudioLoadSnapshot>({
    gpuReady: false,
    gpuBackend: null,
    texturesLoaded: 0,
    texturesTotal: 1,
    hdrisLoaded: 0,
    hdrisTotal: 3,
    currentAsset: 'Initializing WebGPU…',
    warmedUp: false,
  });

  const [previewState, setPreviewState] = useState<MassingState | null>(null);

  const leftHostRef = useRef<HTMLDivElement | null>(null);
  const rightHostRef = useRef<HTMLDivElement | null>(null);
  const massingVpRef = useRef<MassingViewport | null>(null);
  const studioVpRef = useRef<WebGPUStudioViewport | null>(null);
  const syncRef = useRef<CameraSyncManager | null>(null);
  const prevWeaponArchetypeRef = useRef<WeaponArchetype>(weaponSpec.archetype);

  const stateRef = useRef<MassingState>(history.present);
  stateRef.current = history.present;
  const selectedFaceIdRef = useRef<string | null>(selectedFaceId);
  selectedFaceIdRef.current = selectedFaceId;
  const styleRef = useRef<StyleKey>(style);
  styleRef.current = style;
  const streetSpecRef = useRef<StreetSpec | undefined>(streetSpec);
  streetSpecRef.current = streetSpec;
  const settlementSpecRef = useRef<SettlementSpec | undefined>(settlementSpec);
  settlementSpecRef.current = settlementSpec;
  const weaponSpecRef = useRef<WeaponSpec>(weaponSpec);
  weaponSpecRef.current = weaponSpec;

  const commitState = useCallback((next: MassingState, nextFocusFaceId: string | null) => {
    setHistory((h) => ({
      past: [...h.past.slice(-49), h.present],
      present: next,
      future: [],
    }));
    setActivePreset(null);
    setSelectedFaceId(nextFocusFaceId);
  }, []);

  const handleCommitExtrude = useCallback(
    (face: MassingFace, distance: number, insetMargin: number) => {
      const res = applyExtrude(stateRef.current, face, distance, insetMargin, config.scale);
      if (res.state !== stateRef.current) {
        setStreetSpec(undefined);
        setSelectedStreetBuildingId(null);
        commitState(res.state, res.newFaceId);
      }
    },
    [commitState, config.scale]
  );

  const handleCommitSplit = useCallback(
    (face: MassingFace, axis: SplitAxis, ratio: number) => {
      const res = applySplitFace(stateRef.current, face, axis, ratio, config.scale);
      if (res.state !== stateRef.current) {
        setStreetSpec(undefined);
        setSelectedStreetBuildingId(null);
        commitState(res.state, res.newFaceId);
      }
    },
    [commitState, config.scale]
  );

  const handleCommitInset = useCallback(
    (face: MassingFace, margin: number) => {
      const res = applyInsetFace(stateRef.current, face, margin, config.scale);
      if (res.state !== stateRef.current) {
        setStreetSpec(undefined);
        setSelectedStreetBuildingId(null);
        commitState(res.state, res.newFaceId);
        setToolMode('extrude');
      }
    },
    [commitState, config.scale]
  );

  // Mount single shared WebGPU engine ONCE for the lifetime of the app (zero reload on mode switch!)
  useEffect(() => {
    if (!leftHostRef.current || !rightHostRef.current) return;
    setMassingReady(false);

    const onInitError = (error: unknown) => {
      console.error('3D renderer initialization failed', error);
      setGpuError(true);
    };
    const massingVp = new MassingViewport(leftHostRef.current, config.scale, {
      onInitError,
      onReady: () => setMassingReady(true),
      onSelectFace: (face) => setSelectedFaceId(face ? face.id : null),
      onHoverFace: (face) => setHoveredFace(face),
      onPreviewState: (preview) => setPreviewState(preview),
      onDragInfo: (info) => setDragInfo(info),
      onCommitExtrude: handleCommitExtrude,
      onCommitSplit: handleCommitSplit,
      onCommitInset: handleCommitInset,
    });

    const studioVp = new WebGPUStudioViewport(
      rightHostRef.current,
      config,
      createProjectDriver,
      {
        onInitError,
        onBackendReady: (b) => setGpuBackend(b),
        onLoadSnapshot: (s) => setLoadSnapshot(s),
      }
    );
    studioVp.setWeaponCallbacks({
      onBuildUpdated: (res) => setWeaponBuild(res),
      onProjectedSockets: (badges) => setWeaponSocketBadges(badges),
    });

    const sync = new CameraSyncManager(massingVp, studioVp, true);
    massingVpRef.current = massingVp;
    studioVpRef.current = studioVp;
    syncRef.current = sync;

    return () => {
      sync.dispose();
      massingVp.dispose();
      studioVp.dispose();
      syncRef.current = null;
      massingVpRef.current = null;
      studioVpRef.current = null;
    };
  }, [config, handleCommitExtrude, handleCommitInset, handleCommitSplit]);

  // Switch active workspace mode inside the shared engine instantly (0ms, no reload!)
  useEffect(() => {
    const isWeapons = appMode === 'weapons';
    const pauseMassing = isWeapons || Boolean(settlementSpec) || leftPaneCollapsed;
    massingVpRef.current?.setPaused(pauseMassing);
    syncRef.current?.setEnabled(!isWeapons && !settlementSpec && cameraSync);
    studioVpRef.current?.setStudioMode(appMode);
    if (isWeapons && studioVpRef.current && !studioVpRef.current.getCurrentWeaponBuild()) {
      studioVpRef.current.updateWeapon(weaponSpecRef.current, true);
    }
  }, [appMode, cameraSync, settlementSpec, leftPaneCollapsed]);

  useEffect(() => {
    massingVpRef.current?.setMassingState(history.present, selectedFaceId);
  }, [history.present, selectedFaceId]);

  useEffect(() => { massingVpRef.current?.setToolMode(toolMode); }, [toolMode]);
  useEffect(() => { massingVpRef.current?.setSplitAxis(splitAxis); }, [splitAxis]);
  useEffect(() => { massingVpRef.current?.setFloorSnap(floorSnap); }, [floorSnap]);

  const activeState = previewState ?? history.present;
  useEffect(() => {
    studioVpRef.current?.updateContent(activeState, style, toggleA, toggleB, spec, streetSpec, studioOptions, settlementSpec);
  }, [activeState, style, toggleA, toggleB, spec, streetSpec, studioOptions, settlementSpec]);

  useEffect(() => { studioVpRef.current?.applyLighting(lighting); }, [lighting]);
  useEffect(() => { studioVpRef.current?.applyWeather(weather); }, [weather]);
  useEffect(() => { studioVpRef.current?.setPostFXEnabled(postFX); }, [postFX]);

  // Sync Weapon Forge state directly into the shared WebGPUStudioViewport
  useEffect(() => {
    const vp = studioVpRef.current;
    if (!vp) return;
    const archetypeChanged = prevWeaponArchetypeRef.current !== weaponSpec.archetype;
    prevWeaponArchetypeRef.current = weaponSpec.archetype;
    vp.updateWeapon(weaponSpec, archetypeChanged || !vp.getCurrentWeaponBuild());
  }, [weaponSpec]);

  useEffect(() => { studioVpRef.current?.applyWeaponMood(weaponMood); }, [weaponMood]);
  useEffect(() => { studioVpRef.current?.setWeaponShowSockets(weaponShowSockets); }, [weaponShowSockets]);
  useEffect(() => { studioVpRef.current?.setWeaponShowCollisions(weaponShowCollisions); }, [weaponShowCollisions]);
  useEffect(() => { studioVpRef.current?.setWeaponShowGrid(weaponShowGrid); }, [weaponShowGrid]);
  useEffect(() => { studioVpRef.current?.setWeaponShowWireframe(weaponShowWireframe); }, [weaponShowWireframe]);
  useEffect(() => { studioVpRef.current?.setWeaponTargetVisible(weaponShowTarget); }, [weaponShowTarget]);
  useEffect(() => { studioVpRef.current?.setWeaponExploded(weaponExploded); }, [weaponExploded]);
  useEffect(() => { studioVpRef.current?.setWeaponTurntable(weaponTurntable); }, [weaponTurntable]);

  const handleFireWeapon = useCallback(() => {
    studioVpRef.current?.fireWeapon();
  }, []);

  const handleWeaponCameraPreset = useCallback((preset: WeaponCameraPreset) => {
    setWeaponCameraPreset(preset);
    studioVpRef.current?.setWeaponCameraPreset(preset);
  }, []);

  const handleSelectWeaponPreset = useCallback((presetId: string) => {
    const found = WEAPON_PRESETS.find((p) => p.id === presetId) ?? WEAPON_PRESETS[0];
    setWeaponSpec({ ...found.spec });
    setActiveWeaponPreset(found.id);
    setWeaponCameraPreset('hero');
    window.setTimeout(() => studioVpRef.current?.setWeaponCameraPreset('hero'), 0);
  }, []);

  const handleWeaponSpecChange = useCallback((next: WeaponSpec) => {
    setWeaponSpec(next);
    setActiveWeaponPreset(null);
  }, []);

  const handleWeaponLodChange = useCallback((lod: WeaponLODLevel) => {
    setWeaponSpec((cur) => ({ ...cur, lod }));
  }, []);

  const exposedFaces = useMemo(() => computeExposedFaces(history.present), [history.present]);
  const selectedFace = useMemo(
    () => exposedFaces.find((f) => f.id === selectedFaceId && !f.locked) ?? null,
    [exposedFaces, selectedFaceId]
  );

  const metrics = useMemo(() => {
    if (appMode === 'weapons') {
      const m = weaponBuild?.metrics;
      return [
        { label: 'Tris', value: m ? m.triangles.toLocaleString() : '—' },
        { label: 'Length', value: m ? `${m.lengthCm}cm` : '—' },
        { label: 'Sockets', value: m ? String(m.socketCount) : '—' },
        { label: 'LOD', value: `LOD${weaponSpec.lod}` },
      ];
    }
    if (settlementSpec) {
      const sm = computeSettlementMetrics(settlementSpec);
      return [
        { label: 'Buildings', value: String(sm.buildings) },
        { label: 'Span', value: `${sm.spanMeters}m` },
        { label: 'Bridges', value: String(sm.bridges) },
        { label: 'Shops', value: String(sm.shops) },
      ];
    }
    if (streetSpec) {
      const sm = computeStreetSummaryMetrics(streetSpec);
      return [
        { label: 'Buildings', value: String(sm.buildings) },
        { label: 'Length', value: `${sm.lengthMeters}m` },
        { label: 'Max Floors', value: String(sm.maxFloors) },
        { label: 'Shops', value: String(sm.businesses) },
      ];
    }
    const activeFaces = previewState ? computeExposedFaces(previewState) : exposedFaces;
    const m=config.computeMetrics(activeState, activeFaces.filter((f) => !f.locked).length);
    return spec ? [m[0], {label:'Volumes',value:String(activeState.boxes.length)}, {label:'Seed',value:String(spec.seed)},m[3]] : m;
  }, [appMode, weaponBuild, weaponSpec.lod, activeState, exposedFaces, previewState, config, spec, streetSpec, settlementSpec]);

  const frameStateCamera = useCallback(
    (state: MassingState) => {
      const b = computeStateBounds(state);
      const cx = (b.minX + b.maxX) * 0.5;
      const cz = (b.minZ + b.maxZ) * 0.5;
      const spanX = b.maxX - b.minX;
      const spanY = (b.maxY - b.minY) + 2.0; // Include Mansard roof / chimney / roaster flue height cleanly!
      const spanZ = b.maxZ - b.minZ;
      const defPos = new THREE.Vector3(...config.scale.defaultCamPos);
      const defTarget = new THREE.Vector3(...config.scale.defaultCamTarget);
      const baseDir = defPos.clone().sub(defTarget);
      const baseDist = baseDir.length();
      baseDir.normalize();

      const radius = Math.hypot(Math.max(spanX, spanZ) * 0.56, spanY * 0.62);
      const dist = Math.max(baseDist * 0.84, radius * 3.22);
      const target = new THREE.Vector3(cx, Math.max(defTarget.y * 0.62, b.minY + spanY * 0.44), cz);
      const pos = target.clone().addScaledVector(baseDir, dist);
      syncRef.current?.resetBoth(target, pos);
    },
    [config.scale]
  );

  const frameStreetCamera = useCallback((street: StreetSpec, state: MassingState) => {
    const b = computeStateBounds(state);
    const cx = (b.minX + b.maxX) * 0.5;
    const spanX = Math.max(12, b.maxX - b.minX);
    const spanY = Math.max(6, b.maxY - b.minY + 2.0);
    const spanZ = Math.max(10, b.maxZ - b.minZ);
    if (street.layout === 'Both sides') {
      // Elevated diagonal avenue view looking right down the street corridor
      const target = new THREE.Vector3(cx, Math.min(7.5, spanY * 0.36), 0);
      const dist = Math.max(32, spanX * 0.92 + spanZ * 0.45);
      const pos = new THREE.Vector3(
        cx + dist * 0.72,
        Math.max(14, spanY * 1.05 + dist * 0.24),
        dist * 0.52
      );
      syncRef.current?.resetBoth(target, pos);
    } else {
      // Architectural 3/4 street frontage view framing the full row and sidewalk
      const cz = (b.minZ + b.maxZ) * 0.5 + 2.2;
      const target = new THREE.Vector3(cx, Math.min(7.0, spanY * 0.38), cz);
      const radius = Math.hypot(spanX * 0.55, spanY * 0.55, spanZ * 0.4);
      const dist = Math.max(28, radius * 2.55);
      const pos = new THREE.Vector3(
        cx + dist * 0.46,
        Math.max(11, spanY * 0.72 + dist * 0.23),
        cz + dist * 0.84
      );
      syncRef.current?.resetBoth(target, pos);
    }
  }, []);

  const didFrameInitialStreetRef = useRef(false);
  useEffect(() => {
    if (didFrameInitialStreetRef.current || (!massingReady && !gpuBackend)) return;
    didFrameInitialStreetRef.current = true;
    frameStreetCamera(initialStreet, initialMassing);
  }, [massingReady, gpuBackend, frameStreetCamera, initialStreet, initialMassing]);

  const frameStreetWalkCamera = useCallback((street: StreetSpec) => {
    const state = createMassingFromBoxes(massingForStreet(street));
    const b = computeStateBounds(state);
    const roadZ = street.layout === 'Both sides' ? 0 : 4.2 + street.roadWidth * 0.48;
    const startX = b.minX - 6.5;
    const targetX = (b.minX + b.maxX) * 0.5 + (b.maxX - b.minX) * 0.12;
    const pos = new THREE.Vector3(startX, 2.7, roadZ + (street.layout === 'Both sides' ? 1.1 : 0.4));
    const target = new THREE.Vector3(targetX, 4.4, street.layout === 'Both sides' ? -0.4 : 0.6);
    syncRef.current?.resetBoth(target, pos);
  }, []);

  const frameStreetBuildingCamera = useCallback((slot: StreetBuildingSlot) => {
    const wb = getStreetBuildingWorldBounds(slot);
    const cx = (wb.minX + wb.maxX) * 0.5;
    const cz = (wb.minZ + wb.maxZ) * 0.5;
    const spanX = wb.maxX - wb.minX;
    const spanY = wb.maxY + 2.0;
    const dist = Math.max(16, Math.hypot(spanX * 0.72, spanY * 0.72) * 2.65);
    const dirZ = slot.side === 'north' ? 1 : -1;
    const dirX = slot.side === 'north' ? 0.42 : -0.42;
    const target = new THREE.Vector3(cx, Math.max(2.6, spanY * 0.42), cz);
    const pos = new THREE.Vector3(cx + dist * dirX, Math.max(6.2, spanY * 0.55 + dist * 0.18), cz + dist * 0.86 * dirZ);
    syncRef.current?.resetBoth(target, pos);
  }, []);

  const frameSettlementAerial = useCallback((settlement: SettlementSpec) => {
    const { minX, maxX, minZ, maxZ } = settlement.bounds;
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const span = Math.max(maxX - minX, maxZ - minZ);
    const dist = span * 0.72;
    const target = new THREE.Vector3(cx, 4.2, cz - 4);
    const pos = new THREE.Vector3(cx + dist * 0.54, Math.max(24, dist * 0.30), cz + dist * 0.74);
    syncRef.current?.resetBoth(target, pos);
  }, []);

  const frameSettlementSquare = useCallback((settlement: SettlementSpec) => {
    const sq = settlement.blocks.find((b) => b.kind === 'square');
    const cx = sq ? sq.cx : 0;
    const cz = sq ? sq.cz : -4;
    const target = new THREE.Vector3(cx, 3.8, cz - 4);
    const pos = new THREE.Vector3(cx + 22, 11.5, cz + 25);
    syncRef.current?.resetBoth(target, pos);
  }, []);

  const frameSettlementRiver = useCallback((settlement: SettlementSpec) => {
    const br = settlement.bridges[0];
    const bx = br ? (br.x0 + br.x1) * 0.5 : 0;
    const bz = br ? (br.z0 + br.z1) * 0.5 : sampleRiverCenterZ(settlement.riverDef, bx);
    const target = new THREE.Vector3(bx, 1.5, bz);
    const pos = new THREE.Vector3(bx + 36, 13, bz + 24);
    syncRef.current?.resetBoth(target, pos);
  }, []);

  const [flyThroughActive, setFlyThroughActive] = useState(false);

  const stopFlyThrough = useCallback(() => {
    studioVpRef.current?.stopCinematicFlyThrough();
    setFlyThroughActive(false);
  }, []);

  const toggleCinematicFlyThrough = useCallback(() => {
    const vp = studioVpRef.current;
    if (!vp) return;
    if (vp.isFlyThroughActive()) {
      vp.stopCinematicFlyThrough();
      setFlyThroughActive(false);
    } else {
      vp.startCinematicFlyThrough(settlementSpec, streetSpec, (active) => {
        setFlyThroughActive(active);
      });
    }
  }, [settlementSpec, streetSpec]);

  const frameSettlementWalk = useCallback((settlement: SettlementSpec) => {
    stopFlyThrough();
    // Drop right onto a main highway near the central hub at pedestrian eye level (2.4m)!
    const mainEdge = settlement.edges.find((e) => !e.isBridge && e.tier === 'highway') ?? settlement.edges[0];
    if (mainEdge) {
      const a = settlement.nodes[mainEdge.a];
      const b = settlement.nodes[mainEdge.b];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz) || 1;
      const pos = new THREE.Vector3(a.x, 2.5, a.z);
      const target = new THREE.Vector3(a.x + (dx / len) * 18, 4.2, a.z + (dz / len) * 18);
      syncRef.current?.resetBoth(target, pos);
    } else {
      const target = new THREE.Vector3(0, 3.8, -12);
      const pos = new THREE.Vector3(0, 2.5, 10);
      syncRef.current?.resetBoth(target, pos);
    }
  }, [stopFlyThrough]);

  const frameSettlementParcel = useCallback((parcel: SettlementParcel) => {
    setSelectedParcelId(parcel.id);
    const dirX = Math.sin(parcel.rotY);
    const dirZ = Math.cos(parcel.rotY);
    const h = 3.8 + Math.max(0, parcel.spec.floors - 1) * 3.4;
    const dist = Math.max(18, Math.hypot(parcel.width, h) * 1.85);
    const target = new THREE.Vector3(parcel.x, Math.max(2.6, h * 0.44), parcel.z);
    const pos = new THREE.Vector3(
      parcel.x + dirX * dist * 0.85 + dirZ * dist * 0.38,
      Math.max(7.5, h * 0.65 + dist * 0.22),
      parcel.z + dirZ * dist * 0.85 - dirX * dist * 0.38
    );
    syncRef.current?.resetBoth(target, pos);
  }, []);

  const handleSelectPreset = useCallback(
    (presetId: string) => {
      const found = config.presets.find((p) => p.id === presetId) ?? config.presets[0];
      const next = createMassingFromBoxes(found.boxes);
      setHistory((h) => ({
        past: [...h.past.slice(-49), h.present],
        present: next,
        future: [],
      }));
      setActivePreset(found.id);
      setSpec(undefined);
      setStreetSpec(undefined);
      setSettlementSpec(undefined);
      setSelectedStreetBuildingId(null);
      setSelectedParcelId(null);
      setToggleA(true);
      setToggleB(true);
      if (found.defaultStyle) setStyle(found.defaultStyle);
      setSelectedFaceId(findPrimaryFaceId(next));
      setToolMode('extrude');
      frameStateCamera(next);
    },
    [config.presets, frameStateCamera]
  );

  const handleGenerate = (nextSpec: BuildingSpec) => {
    const next = createMassingFromBoxes(massingForSpec(nextSpec));
    setSpec(nextSpec);
    setStreetSpec(undefined);
    setSettlementSpec(undefined);
    setSelectedStreetBuildingId(null);
    setSelectedParcelId(null);
    setPreviewState(null);
    setToggleA(hasSeating(nextSpec.business) && nextSpec.business !== 'Sushi bar' && nextSpec.business !== 'Ramen shop');
    setToggleB(!['None','Convenience store','Ramen shop','Sushi bar','Izakaya'].includes(nextSpec.business));
    commitState(next, findPrimaryFaceId(next));
    setToolMode('extrude');
    frameStateCamera(next);
  };

  const handleGenerateStreet = useCallback(
    (nextStreet: StreetSpec, frameCamera = true) => {
      const next = createMassingFromBoxes(massingForStreet(nextStreet));
      setStreetSpec(nextStreet);
      setSettlementSpec(undefined);
      setSelectedParcelId(null);
      setSpec(undefined);
      setPreviewState(null);
      setToggleA(true);
      setToggleB(true);
      setSelectedStreetBuildingId((prev) =>
        prev && nextStreet.buildings.some((b) => b.id === prev) ? prev : null
      );
      commitState(next, findPrimaryFaceId(next));
      setToolMode('extrude');
      if (frameCamera) frameStreetCamera(nextStreet, next);
    },
    [commitState, frameStreetCamera]
  );

  const handleGenerateSettlement = useCallback(
    (nextSettlement: SettlementSpec, frameCamera = true) => {
      setSettlementSpec(nextSettlement);
      setStreetSpec(undefined);
      setSpec(undefined);
      setSelectedStreetBuildingId(null);
      setSelectedParcelId(null);
      setPreviewState(null);
      setToggleA(true);
      setToggleB(true);
      if (frameCamera) frameSettlementAerial(nextSettlement);
    },
    [frameSettlementAerial]
  );

  const exportSpec = () => {
    const payload = settlementSpec
      ? { version: 3, mode: 'settlement', style, settlement: settlementSpec, lighting, weather, terrace: toggleA, awnings: toggleB }
      : streetSpec
        ? { version: 2, mode: 'street', style, street: streetSpec, lighting, weather, terrace: toggleA, awnings: toggleB }
        : { version: 1, style, spec: spec ?? null, massing: history.present, lighting, weather, terrace: toggleA, awnings: toggleB };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = settlementSpec ? `facade-${settlementSpec.scale.toLowerCase()}.json` : streetSpec ? 'facade-street.json' : 'facade-building.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleResetCamera = useCallback(() => {
    if (settlementSpecRef.current) {
      frameSettlementAerial(settlementSpecRef.current);
    } else if (streetSpecRef.current) {
      frameStreetCamera(streetSpecRef.current, stateRef.current);
    } else {
      frameStateCamera(stateRef.current);
    }
  }, [frameStateCamera, frameStreetCamera, frameSettlementAerial]);

  const handleUndo = useCallback(() => {
    setHistory((h) => {
      if (h.past.length === 0) return h;
      const prev = h.past[h.past.length - 1];
      setSelectedFaceId(findPrimaryFaceId(prev));
      setActivePreset(null);
      return { past: h.past.slice(0, -1), present: prev, future: [h.present, ...h.future] };
    });
  }, []);

  const handleRedo = useCallback(() => {
    setHistory((h) => {
      if (h.future.length === 0) return h;
      const next = h.future[0];
      setSelectedFaceId(findPrimaryFaceId(next));
      setActivePreset(null);
      return { past: [...h.past, h.present], present: next, future: h.future.slice(1) };
    });
  }, []);

  // Expose live interactive choreography API for automated QA & 1080p viral video capture
  useEffect(() => {
    window.__vcStudio = {
      isReady: () => Boolean(massingReady && studioVpRef.current?.isFullyWarmedUp()),
      setCamera: (pos, target) => {
        syncRef.current?.resetBoth(new THREE.Vector3(...target), new THREE.Vector3(...pos));
      },
      getCamera: () => {
        const vp = studioVpRef.current;
        if (!vp) return { pos: config.scale.defaultCamPos, target: config.scale.defaultCamTarget };
        const p = vp.camera.position, t = vp.controls.target;
        return { pos: [p.x, p.y, p.z], target: [t.x, t.y, t.z] };
      },
      selectPreset: (id) => handleSelectPreset(id),
      selectStyle: (id) => setStyle(id),
      selectLighting: (id) => setLighting(id),
      selectWeather: (id) => setWeather(id),
      setPostFX: (enabled) => setPostFX(enabled),
      setCaptureMode: (enabled) => {
        if (massingVpRef.current) massingVpRef.current.controls.enableDamping = !enabled;
        if (studioVpRef.current) studioVpRef.current.controls.enableDamping = !enabled;
      },
      setToggleA: (enabled) => setToggleA(enabled),
      setToggleB: (enabled) => setToggleB(enabled),
      selectFaceByDir: (dir, mode = 'largest', index = 0) => {
        let faces = computeExposedFaces(stateRef.current).filter((f) => !f.locked && f.dir === dir);
        if (faces.length === 0) return false;
        if (mode === 'center-lower') {
          const lower = faces.filter((f) => f.center[1] < 4.5);
          if (lower.length > 0) faces = lower;
          faces.sort(
            (a, b) =>
              b.width * b.height - a.width * a.height ||
              Math.abs(a.center[0]) - Math.abs(b.center[0])
          );
        } else if (mode === 'highest') {
          faces.sort((a, b) => b.center[1] - a.center[1] || b.width * b.height - a.width * a.height);
        } else if (mode === 'lowest') {
          faces.sort((a, b) => a.center[1] - b.center[1] || b.width * b.height - a.width * a.height);
        } else if (mode === 'smallest') {
          faces.sort((a, b) => a.width * a.height - b.width * b.height);
        } else {
          faces.sort((a, b) => b.width * b.height - a.width * a.height);
        }
        const picked = faces[Math.min(Math.max(0, index), faces.length - 1)];
        setSelectedFaceId(picked.id);
        return true;
      },
      previewExtrude: (delta, isSetback = false) => {
        const faces = computeExposedFaces(stateRef.current);
        const f = faces.find((x) => x.id === selectedFaceIdRef.current && !x.locked);
        if (!f) return;
        massingVpRef.current?.showProgrammaticDragPreview(f, delta, isSetback);
        const inset = isSetback && delta > 0 ? config.scale.defaultInset : 0;
        if (Math.abs(delta) >= config.scale.minBoxSize * 0.25) {
          const res = applyExtrude(stateRef.current, f, delta, inset, config.scale);
          setPreviewState(res.state);
        } else {
          setPreviewState(null);
        }
      },
      commitExtrude: (delta, isSetback = false) => {
        const faces = computeExposedFaces(stateRef.current);
        const f = faces.find((x) => x.id === selectedFaceIdRef.current && !x.locked);
        massingVpRef.current?.showProgrammaticDragPreview(null, 0, false);
        setPreviewState(null);
        if (!f) return;
        const inset = isSetback && delta > 0 ? config.scale.defaultInset : 0;
        handleCommitExtrude(f, delta, inset);
      },
      splitSelected: (axis = 'auto', ratio = 0.5) => {
        const faces = computeExposedFaces(stateRef.current);
        const f = faces.find((x) => x.id === selectedFaceIdRef.current && !x.locked);
        if (f) handleCommitSplit(f, axis, ratio);
      },
      insetSelected: () => {
        const faces = computeExposedFaces(stateRef.current);
        const f = faces.find((x) => x.id === selectedFaceIdRef.current && !x.locked);
        if (f) handleCommitInset(f, config.scale.defaultInset);
      },
      resetCamera: () => handleResetCamera(),
      getPresets: () => config.presets.map((p) => p.id),
      getBounds: () => computeStateBounds(stateRef.current),
      generateStreet: (params, styleOverride) => {
        const nextStyle = styleOverride ?? styleRef.current;
        if (styleOverride) setStyle(styleOverride);
        const built = createStreetSpec(
          {
            seed: params.seed ?? 10472,
            count: params.count ?? 5,
            layout: params.layout ?? 'Row',
            density: params.density ?? 'Attached',
            district: params.district ?? 'Mixed retail',
            roadWidth: params.roadWidth ?? 9,
            neon: params.neon ?? 'Subtle',
            weathering: params.weathering ?? 25,
          },
          nextStyle
        );
        handleGenerateStreet(built, true);
        return built;
      },
      getStreet: () => streetSpecRef.current,
      generateSettlement: (params, styleOverride) => {
        const nextStyle = styleOverride ?? styleRef.current;
        if (styleOverride) setStyle(styleOverride);
        const built = createSettlementSpec(
          {
            seed: params.seed ?? DEFAULT_SETTLEMENT_PARAMS.seed,
            scale: params.scale ?? DEFAULT_SETTLEMENT_PARAMS.scale,
            size: params.size ?? DEFAULT_SETTLEMENT_PARAMS.size,
            pattern: params.pattern ?? DEFAULT_SETTLEMENT_PARAMS.pattern,
            density: params.density ?? DEFAULT_SETTLEMENT_PARAMS.density,
            blockSize: params.blockSize ?? DEFAULT_SETTLEMENT_PARAMS.blockSize,
            heightScale: params.heightScale ?? DEFAULT_SETTLEMENT_PARAMS.heightScale,
            river: params.river ?? DEFAULT_SETTLEMENT_PARAMS.river,
            fog: params.fog ?? DEFAULT_SETTLEMENT_PARAMS.fog,
            neon: params.neon ?? DEFAULT_SETTLEMENT_PARAMS.neon,
            weathering: params.weathering ?? DEFAULT_SETTLEMENT_PARAMS.weathering,
          },
          nextStyle
        );
        handleGenerateSettlement(built, true);
        return built;
      },
      getSettlement: () => settlementSpecRef.current,
      setAppMode: (mode) => setAppMode(mode),
    };
    window.__vcWeaponStudio = {
      isReady: () => Boolean(gpuBackend && studioVpRef.current?.getCurrentWeaponBuild()),
      setSpec: (partial) => handleWeaponSpecChange({ ...weaponSpecRef.current, ...partial }),
      setArchetype: (arch) => handleWeaponSpecChange(defaultSpecForArchetype(arch, weaponSpecRef.current)),
      setMood: (m) => setWeaponMood(m),
      setCameraPreset: (p) => handleWeaponCameraPreset(p),
      setExploded: (e) => setWeaponExploded(e),
      setShowSockets: (s) => setWeaponShowSockets(s),
      setShowCollisions: (c) => setWeaponShowCollisions(c),
      getMetrics: () => studioVpRef.current?.getCurrentWeaponBuild()?.metrics ?? null,
      getSockets: () => studioVpRef.current?.getCurrentWeaponBuild()?.sockets ?? [],
    };
    return () => {
      delete window.__vcStudio;
      delete window.__vcWeaponStudio;
    };
  }, [
    config,
    gpuBackend,
    massingReady,
    handleSelectPreset,
    handleCommitExtrude,
    handleCommitSplit,
    handleCommitInset,
    handleResetCamera,
    handleGenerateStreet,
    handleGenerateSettlement,
    handleWeaponSpecChange,
    handleWeaponCameraPreset,
  ]);

  useEffect(() => {
    if (appMode !== 'weapons') return;
    const onWeaponKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      if (e.code === 'Space') {
        e.preventDefault();
        studioVpRef.current?.fireWeapon();
      }
    };
    window.addEventListener('keydown', onWeaponKeyDown);
    return () => window.removeEventListener('keydown', onWeaponKeyDown);
  }, [appMode]);

  useEffect(() => {
    if (appMode !== 'architecture' || settlementSpec) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo(); else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && key === 'y') { e.preventDefault(); handleRedo(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (key === 'e') setToolMode('extrude');
      else if (key === 's') setToolMode('setback');
      else if (key === 'k') setToolMode('split');
      else if (key === 'i') setToolMode('inset');
      else if (key === 'g') setFloorSnap((v) => !v);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [appMode, settlementSpec, handleRedo, handleUndo]);

  const activeStyleAccent =
    config.styles.find((s) => s.id === style)?.accent ?? '#e2c08d';

  const handleTopBarResetCamera = useCallback(() => {
    if (appMode === 'weapons') {
      handleWeaponCameraPreset('hero');
    } else {
      handleResetCamera();
    }
  }, [appMode, handleResetCamera, handleWeaponCameraPreset]);

  const isWeapons = appMode === 'weapons';
  const isDarkWeaponMood = isWeapons && weaponMood !== 'studio';

  return (
    <div className="app-shell">
      {gpuError ? <div role="alert" style={{position:'fixed',inset:0,zIndex:9999,display:'grid',placeContent:'center',textAlign:'center',background:'white',padding:24}}>
        <h2>3D preview unavailable</h2>
        <p style={{maxWidth:460,margin:'14px auto',lineHeight:1.5}}>The graphics engine couldn’t start. Enable hardware acceleration and restart your browser, or try a browser with WebGPU or WebGL 2 support.</p>
        <button style={{justifySelf:'center',padding:'8px 16px',cursor:'pointer'}} onClick={()=>window.location.reload()}>Reload studio</button>
      </div> : <LoadingOverlay
        title={config.name}
        subtitle={config.subtitle}
        massingReady={massingReady}
        snapshot={loadSnapshot}
      />}

      <TopBar
        config={config}
        appMode={appMode}
        onChangeAppMode={setAppMode}
        activePreset={activePreset}
        weaponPresets={WEAPON_PRESETS}
        activeWeaponPreset={activeWeaponPreset}
        metrics={metrics}
        cameraSync={cameraSync}
        weaponTurntable={weaponTurntable}
        onSelectPreset={handleSelectPreset}
        onSelectWeaponPreset={handleSelectWeaponPreset}
        onToggleCameraSync={() => setCameraSync((v) => !v)}
        onToggleWeaponTurntable={() => setWeaponTurntable((v) => !v)}
        onResetCamera={handleTopBarResetCamera}
      />

      <div style={{ display: isWeapons ? 'none' : 'contents' }}>
        <GeneratorPanel
          style={style}
          onStyle={setStyle}
          onLighting={setLighting}
          onGenerate={handleGenerate}
          onGenerateStreet={handleGenerateStreet}
          onGenerateSettlement={handleGenerateSettlement}
          onExport={exportSpec}
          active={Boolean(spec)}
          street={streetSpec}
          settlement={settlementSpec}
          selectedBuildingId={selectedStreetBuildingId}
          onSelectBuilding={setSelectedStreetBuildingId}
          onFocusBuilding={frameStreetBuildingCamera}
          onFrameStreet={() => {
            stopFlyThrough();
            if (streetSpec) frameStreetCamera(streetSpec, stateRef.current);
          }}
          onWalkStreet={() => {
            stopFlyThrough();
            if (streetSpec) frameStreetWalkCamera(streetSpec);
          }}
          onFrameSettlementAerial={() => {
            stopFlyThrough();
            if (settlementSpec) frameSettlementAerial(settlementSpec);
          }}
          onFrameSettlementSquare={() => {
            stopFlyThrough();
            if (settlementSpec) frameSettlementSquare(settlementSpec);
          }}
          onFrameSettlementRiver={() => {
            stopFlyThrough();
            if (settlementSpec) frameSettlementRiver(settlementSpec);
          }}
          onWalkSettlement={() => settlementSpec && frameSettlementWalk(settlementSpec)}
          flyThroughActive={flyThroughActive}
          onToggleFlyThrough={toggleCinematicFlyThrough}
        />
      </div>

      <SplitPane
        fixedLeftWidth={isWeapons ? 344 : undefined}
        leftCollapsed={leftPaneCollapsed}
        onToggleLeftCollapsed={() => setLeftPaneCollapsed((v) => !v)}
        expandLabel={settlementSpec ? 'Urban Map' : 'Massing Studio'}
        left={
          <div className="viewport-pane">
            <div
              className="viewport-pane"
              style={{ display: isWeapons ? 'none' : 'block' }}
            >
              <div ref={leftHostRef} className="canvas-host" style={{ display: settlementSpec ? 'none' : 'block' }} />
              {settlementSpec && (
                <UrbanMapCanvas
                  settlement={settlementSpec}
                  selectedParcelId={selectedParcelId}
                  onSelectParcel={frameSettlementParcel}
                />
              )}
              <div className="viewport-header">
                <div className="view-badge">
                  <span className="view-dot cad" />
                  <span className="view-badge-title">{settlementSpec ? 'URBAN PLAN MAP' : 'MASSING STUDIO'}</span>
                  <span className="view-badge-sub">
                    {settlementSpec ? `${settlementSpec.scale} · Click parcel to focus` : 'Programmatic Face Extrusion'}
                  </span>
                </div>
                {!settlementSpec && hoveredFace && !dragInfo && (
                  <div className="hover-pill">
                    {dirLabel(hoveredFace.dir)} · {hoveredFace.width.toFixed(2)}×{hoveredFace.height.toFixed(2)}m
                  </div>
                )}
              </div>

              {!settlementSpec && (
                <MassingToolbar
                  scale={config.scale}
                  toolMode={toolMode}
                  splitAxis={splitAxis}
                  floorSnap={floorSnap}
                  canUndo={history.past.length > 0}
                  canRedo={history.future.length > 0}
                  selectedFace={selectedFace}
                  onToolChange={setToolMode}
                  onSplitAxisChange={setSplitAxis}
                  onToggleFloorSnap={() => setFloorSnap((v) => !v)}
                  onUndo={handleUndo}
                  onRedo={handleRedo}
                  onResetBox={() => handleSelectPreset(config.presets[0].id)}
                  onQuickExtrude={(dist, inset = 0) => selectedFace && handleCommitExtrude(selectedFace, dist, inset)}
                  onQuickSplit={() => selectedFace && handleCommitSplit(selectedFace, splitAxis, 0.5)}
                  onQuickInset={() => selectedFace && handleCommitInset(selectedFace, config.scale.defaultInset)}
                />
              )}
            </div>

            {isWeapons && (
              <WeaponSidebar
                spec={weaponSpec}
                build={weaponBuild}
                exploded={weaponExploded}
                onToggleExploded={() => setWeaponExploded((v) => !v)}
                onChangeSpec={handleWeaponSpecChange}
              />
            )}
          </div>
        }
        right={
          <div className={`viewport-pane ${isDarkWeaponMood ? 'dark-weapon-pane' : ''}`}>
            <div ref={rightHostRef} className="canvas-host" />

            {isWeapons ? (
              <WeaponViewportOverlay
                spec={weaponSpec}
                build={weaponBuild}
                gpuBackend={gpuBackend}
                mood={weaponMood}
                cameraPreset={weaponCameraPreset}
                showSockets={weaponShowSockets}
                showCollisions={weaponShowCollisions}
                showGrid={weaponShowGrid}
                showWireframe={weaponShowWireframe}
                showTarget={weaponShowTarget}
                exploded={weaponExploded}
                turntable={weaponTurntable}
                socketBadges={weaponSocketBadges}
                onFire={handleFireWeapon}
                onMood={setWeaponMood}
                onCameraPreset={handleWeaponCameraPreset}
                onToggleSockets={() => setWeaponShowSockets((v) => !v)}
                onToggleCollisions={() => setWeaponShowCollisions((v) => !v)}
                onToggleGrid={() => setWeaponShowGrid((v) => !v)}
                onToggleWireframe={() => setWeaponShowWireframe((v) => !v)}
                onToggleTarget={() => setWeaponShowTarget((v) => !v)}
                onToggleExploded={() => setWeaponExploded((v) => !v)}
                onToggleTurntable={() => setWeaponTurntable((v) => !v)}
                onLodChange={handleWeaponLodChange}
              />
            ) : (
              <>
                <div className="viewport-header">
                  <div className="view-badge">
                    <span className="view-dot pbr" />
                    <span className="view-badge-title">PROCEDURAL PBR</span>
                    <span className="view-badge-sub">{config.rightBadgeSub}</span>
                  </div>
                  <div className="right-status-pills">
                    {gpuBackend && (
                      <div className={`status-pill ${gpuBackend === 'WebGPU' ? 'webgpu' : 'webgl'}`}>
                        <span className="status-dot" />
                        {gpuBackend}
                      </div>
                    )}
                  </div>
                </div>

                <StudioInspector options={studioOptions} onChange={setStudioOptions} />

                <RightControls
                  config={config}
                  style={style}
                  lighting={lighting}
                  weather={weather}
                  postFX={postFX}
                  toggleA={toggleA}
                  toggleB={toggleB}
                  onStyleChange={setStyle}
                  onLightingChange={setLighting}
                  onWeatherChange={setWeather}
                  onTogglePostFX={() => setPostFX((v) => !v)}
                  onToggleA={() => setToggleA((v) => !v)}
                  onToggleB={() => setToggleB((v) => !v)}
                />

                <ContactCard
                  accent={activeStyleAccent}
                  repoSlug={config.repoSlug}
                  ready={massingReady && loadSnapshot.warmedUp}
                />
              </>
            )}
          </div>
        }
      />

      {!isWeapons && dragInfo && dragInfo.active && (
        <div
          className={`drag-tooltip ${dragInfo.isCarve ? 'carve' : dragInfo.isSetback ? 'setback' : ''}`}
          style={{ left: dragInfo.screenX, top: dragInfo.screenY }}
        >
          {dragInfo.label}
        </div>
      )}
    </div>
  );
};
