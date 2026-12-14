import React, { useEffect, useState } from 'react';
import type { LightingKey, StyleKey } from '../core/types';
import {
  BUILDING_TYPES,
  BUSINESS_TYPES,
  DEFAULT_SPEC,
  GROUND_FLOORS,
  NEON_STYLES,
  defaultTenant,
  isSingleStory,
  minFrontage,
  neonText, NEON_TEXT,
  neonPair,
  normalizeSpec,
  randomSpec,
  usesTenant,
  type BuildingSpec,
  type GroundFloor,
} from '../project/procedural';
import {
  DEFAULT_STREET_PARAMS,
  STREET_DENSITIES,
  STREET_DISTRICTS,
  STREET_LAYOUTS,
  STREET_NEON_MODES,
  createStreetSpec,
  rerollStreetBuilding,
  updateStreetBuilding,
  type StreetBuildingSlot,
  type StreetDensity,
  type StreetDistrict,
  type StreetLayout,
  type StreetNeonMode,
  type StreetParams,
  type StreetSpec,
} from '../project/street';
import {
  DEFAULT_SETTLEMENT_PARAMS,
  ROAD_PATTERNS,
  SETTLEMENT_SCALES,
  SETTLEMENT_SIZES,
  type RoadPattern,
  type SettlementParams,
  type SettlementScale,
  type SettlementSize,
  type SettlementSpec,
} from '../settlement/types';
import { createSettlementSpec } from '../settlement/layout';

interface Props {
  style: StyleKey;
  onStyle: (s: StyleKey) => void;
  onLighting: (l: LightingKey) => void;
  onGenerate: (s: BuildingSpec) => void;
  onGenerateStreet: (street: StreetSpec, frameCamera?: boolean) => void;
  onGenerateSettlement: (settlement: SettlementSpec, frameCamera?: boolean) => void;
  onExport: () => void;
  active: boolean;
  street?: StreetSpec;
  settlement?: SettlementSpec;
  selectedBuildingId: string | null;
  onSelectBuilding: (id: string | null) => void;
  onFocusBuilding: (slot: StreetBuildingSlot) => void;
  onFrameStreet: () => void;
  onWalkStreet: () => void;
  onFrameSettlementAerial: () => void;
  onFrameSettlementSquare: () => void;
  onFrameSettlementRiver: () => void;
  onWalkSettlement: () => void;
  flyThroughActive: boolean;
  onToggleFlyThrough: () => void;
}

function shortLotLabel(slot: StreetBuildingSlot, bothSides: boolean): string {
  const prefix = bothSides ? (slot.side === 'north' ? 'N' : 'S') : '#';
  const main = slot.spec.business !== 'None' ? slot.spec.business : slot.spec.type;
  return `${prefix}${slot.index + 1} ${main} · ${slot.spec.floors}F`;
}

export function GeneratorPanel({
  style,
  onStyle,
  onLighting,
  onGenerate,
  onGenerateStreet,
  onGenerateSettlement,
  onExport,
  active,
  street,
  settlement,
  selectedBuildingId,
  onSelectBuilding,
  onFocusBuilding,
  onFrameStreet,
  onWalkStreet,
  onFrameSettlementAerial,
  onFrameSettlementSquare,
  onFrameSettlementRiver,
  onWalkSettlement,
  flyThroughActive,
  onToggleFlyThrough,
}: Props) {
  const [panelMode, setPanelMode] = useState<'building' | 'street' | 'settlement'>(
    settlement ? 'settlement' : street ? 'street' : 'building'
  );
  const [spec, setSpec] = useState<BuildingSpec>(DEFAULT_SPEC);
  const [streetDraft, setStreetDraft] = useState<StreetParams>(DEFAULT_STREET_PARAMS);
  const [settlementDraft, setSettlementDraft] = useState<SettlementParams>(DEFAULT_SETTLEMENT_PARAMS);

  useEffect(() => {
    if (settlement) {
      setPanelMode('settlement');
      setSettlementDraft({
        seed: settlement.seed,
        scale: settlement.scale,
        size: settlement.size,
        pattern: settlement.pattern,
        density: settlement.density,
        blockSize: settlement.blockSize,
        heightScale: settlement.heightScale,
        river: settlement.river,
        fog: settlement.fog,
        neon: settlement.neon,
        weathering: settlement.weathering,
      });
    } else if (street) {
      setPanelMode('street');
      setStreetDraft({
        seed: street.seed,
        count: street.count,
        layout: street.layout,
        density: street.density,
        district: street.district,
        roadWidth: street.roadWidth,
        neon: street.neon,
        weathering: street.weathering,
      });
    }
  }, [street, settlement]);

  const change = <K extends keyof BuildingSpec>(key: K, value: BuildingSpec[K]) =>
    setSpec((s) => ({ ...s, [key]: value }));
  // A single-story constraint applies only to the generated model.
  const updateDraft = (next: BuildingSpec) =>
    setSpec((previous) => (isSingleStory(next.type) ? { ...next, floors: previous.floors } : next));
  const apply = (s: BuildingSpec) => {
    const next = normalizeSpec(s);
    updateDraft(next);
    onGenerate(next);
  };

  const changeStreet = <K extends keyof StreetParams>(key: K, value: StreetParams[K]) =>
    setStreetDraft((s) => ({ ...s, [key]: value }));

  const applyStreet = (params: StreetParams, styleOverride?: StyleKey) => {
    const targetStyle = styleOverride ?? style;
    if (styleOverride) onStyle(styleOverride);
    setStreetDraft(params);
    const built = createStreetSpec(params, targetStyle);
    onGenerateStreet(built, true);
  };

  const changeSettlement = <K extends keyof SettlementParams>(key: K, value: SettlementParams[K]) =>
    setSettlementDraft((s) => ({ ...s, [key]: value }));

  const applySettlement = (params: SettlementParams, styleOverride?: StyleKey) => {
    const targetStyle = styleOverride ?? style;
    if (styleOverride) onStyle(styleOverride);
    setSettlementDraft(params);
    const built = createSettlementSpec(params, targetStyle);
    onGenerateSettlement(built, true);
  };

  const switchMode = (nextMode: 'building' | 'street' | 'settlement') => {
    setPanelMode(nextMode);
    if (nextMode === 'street' && !street) {
      applyStreet(streetDraft);
    } else if (nextMode === 'settlement' && !settlement) {
      applySettlement(settlementDraft);
    }
  };

  const pair = neonPair(spec);
  const wording = neonText(spec,style);
  const mode = spec.groundFloor ?? 'Default';
  const commercial = usesTenant(spec.type, mode);
  const minimum = minFrontage(spec.type, mode);
  const chooseType = (type: BuildingSpec['type']) =>
    setSpec({ ...spec, type, groundFloor: 'Default', business: defaultTenant(type), secondBusiness: undefined });
  const chooseMode = (groundFloor: GroundFloor) => updateDraft(normalizeSpec({ ...spec, groundFloor }));
  const tenants = BUSINESS_TYPES.filter((v) => v !== 'None');
  const nextSeed = () => Math.floor(Math.random() * 2147483647);

  const selectedSlot = street?.buildings.find((b) => b.id === selectedBuildingId) ?? null;

  const updateSlot = (updater: (s: BuildingSpec) => BuildingSpec) => {
    if (!street || !selectedSlot) return;
    const updated = updateStreetBuilding(street, selectedSlot.id, updater);
    onGenerateStreet(updated, false);
  };

  const label: React.CSSProperties = {
    display: 'flex',
    flexDirection: 'column',
    gap: 3,
    fontSize: 10,
    fontWeight: 600,
    color: '#56616d',
  };
  const input: React.CSSProperties = {
    font: 'inherit',
    fontSize: 12,
    color: '#172331',
    background: '#fff',
    border: '1px solid #d5dce4',
    borderRadius: 5,
    padding: '5px 7px',
    minWidth: 0,
  };
  const modeBtn = (isActive: boolean): React.CSSProperties => ({
    font: 'inherit',
    fontSize: 11,
    fontWeight: 700,
    padding: '4px 9px',
    borderRadius: 5,
    border: '1px solid ' + (isActive ? '#245e50' : '#cfd7e0'),
    background: isActive ? '#245e50' : '#fff',
    color: isActive ? '#fff' : '#334155',
    cursor: 'pointer',
  });

  const statusText = settlement
    ? `${settlement.scale} · ${settlement.parcels.length} buildings`
    : street
      ? `Street · ${street.buildings.length} buildings`
      : active
        ? 'Procedural mode'
        : 'Preset mode';

  return (
    <section
      aria-label="Procedural building controls"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        padding: '8px 14px',
        borderBottom: '1px solid #d5dce4',
        background: '#f6f8fa',
        flexShrink: 0,
        zIndex: 29,
      }}
    >
      <div style={{ display: 'flex', gap: 10, alignItems: 'end', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignSelf: 'center', marginRight: 2 }}>
          <div style={{ display: 'flex', gap: 4 }} role="tablist" aria-label="Generator mode">
            <button
              type="button"
              role="tab"
              aria-selected={panelMode === 'building'}
              style={modeBtn(panelMode === 'building')}
              onClick={() => switchMode('building')}
            >
              Building
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={panelMode === 'street'}
              style={modeBtn(panelMode === 'street')}
              onClick={() => switchMode('street')}
            >
              Street
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={panelMode === 'settlement'}
              style={modeBtn(panelMode === 'settlement')}
              onClick={() => switchMode('settlement')}
            >
              City / Town
            </button>
          </div>
          <span style={{ fontSize: 10, fontWeight: 500, color: '#657080' }}>{statusText}</span>
        </div>

        {panelMode === 'building' ? (
          <>
            <label style={label}>
              Building
              <select
                style={input}
                value={spec.type}
                onChange={(e) => chooseType(e.target.value as BuildingSpec['type'])}
              >
                {BUILDING_TYPES.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <label style={label}>
              Region
              <select style={input} value={style} onChange={(e) => onStyle(e.target.value as StyleKey)}>
                <option value="style-a">French / Paris</option>
                <option value="style-b">American / SoHo</option>
                <option value="style-c">Japanese / Tokyo</option>
                <option value="style-d">New York / Midtown</option>
                <option value="style-e">California / Suburb</option>
                <option value="style-f">Indian / Mumbai</option>
                <option value="style-g">Chinese / Urban Block</option>
                <option value="style-h">Italian / Rome</option>
                <option value="style-i">Cyberpunk / Neo-Metro</option>
              </select>
            </label>
            <label style={label}>
              Ground floor
              <select
                aria-label="Ground floor"
                style={input}
                value={mode}
                onChange={(e) => chooseMode(e.target.value as GroundFloor)}
              >
                {GROUND_FLOORS.filter((v) => spec.type !== 'Hotel' || v !== 'Commercial storefront').map((v) => (
                  <option value={v} key={v}>
                    {v === 'Default' && spec.type === 'Hotel'
                      ? 'Hotel lobby only'
                      : v === 'Multiple storefronts' && spec.type === 'Hotel'
                        ? 'Lobby and two storefronts'
                        : v}
                  </option>
                ))}
              </select>
            </label>
            {commercial && (
              <label style={label}>
                Business
                <select
                  aria-label="Business"
                  style={input}
                  value={spec.business}
                  onChange={(e) => change('business', e.target.value as BuildingSpec['business'])}
                >
                  {tenants.map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
            )}
            {mode === 'Multiple storefronts' && (
              <label style={label}>
                Second business
                <select
                  aria-label="Second business"
                  style={input}
                  value={spec.secondBusiness}
                  onChange={(e) => change('secondBusiness', e.target.value as BuildingSpec['business'])}
                >
                  {tenants.map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
            )}
            <label style={label}>
              Floors
              <input
                style={{ ...input, width: 55 }}
                type="number"
                min={1}
                max={12}
                disabled={isSingleStory(spec.type)}
                value={isSingleStory(spec.type) ? 1 : spec.floors}
                onChange={(e) => change('floors', Number(e.target.value))}
              />
            </label>
            <label style={label}>
              Width (m)
              <input
                style={{ ...input, width: 60 }}
                type="number"
                min={minimum}
                max={24}
                step={0.5}
                value={spec.width}
                onChange={(e) => change('width', Number(e.target.value))}
              />
            </label>
            {minimum > 4 && <small style={{ fontSize: 10 }}>Min. {minimum} m</small>}
            <label style={label}>
              Depth (m)
              <input
                style={{ ...input, width: 60 }}
                type="number"
                min={4}
                max={24}
                step={0.5}
                value={spec.depth}
                onChange={(e) => change('depth', Number(e.target.value))}
              />
            </label>
            <label style={label}>
              Roof
              <select
                style={input}
                value={spec.roof}
                onChange={(e) => change('roof', e.target.value as BuildingSpec['roof'])}
              >
                {['Regional', 'Flat', 'Gabled'].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <label style={label}>
              Neon
              <select
                aria-label="Neon"
                style={input}
                value={spec.neon ?? 'Off'}
                onChange={(e) => change('neon', e.target.value as BuildingSpec['neon'])}
              >
                {NEON_STYLES.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            {spec.neon && spec.neon !== 'Off' && (
              <label style={label}>
                Neon height (m)
                <input
                  style={{ ...input, width: 70 }}
                  type="number"
                  min={2}
                  max={10}
                  step={0.5}
                  value={spec.neonHeight ?? 6}
                  onChange={(e) => change('neonHeight', Number(e.target.value))}
                />
              </label>
            )}
            {spec.neon && spec.neon !== 'Off' && (
              <>
      <label style={label}>Neon text<select style={input} value={spec.neonText??'Auto'} onChange={e=>change('neonText',e.target.value as BuildingSpec['neonText'])}>
        {NEON_TEXT.map(v=><option key={v}>{v}</option>)}
      </select></label>
      {spec.neonText!=='Business type'&&<label style={label}>Sign name<input style={{...input,width:114}} maxLength={18} placeholder={wording.fallback} value={spec.neonName??''} onChange={e=>change('neonName',e.target.value)}/></label>}
      {spec.neonText!=='Name'&&<label style={label}>Type on sign<input style={{...input,width:106}} maxLength={18} placeholder={wording.defaultLabel} value={spec.neonType??''} onChange={e=>change('neonType',e.target.value)}/></label>}
      <small style={{fontSize:11,color:'#245e50',alignSelf:'center',maxWidth:150,overflowWrap:'anywhere'}}>{wording.parts.join(' ')}</small>
              </>
            )}
            {spec.neon && spec.neon !== 'Off' && (
              <>
                <label style={label}>
                  Random colors
                  <input
                    type="checkbox"
                    checked={!!spec.randomNeon}
                    onChange={(e) => apply({ ...spec, randomNeon: e.target.checked })}
                  />
                </label>
                {pair && (
                  <button
                    style={{ ...input, cursor: 'pointer' }}
                    onClick={() => apply({ ...spec, neonRoll: (spec.neonRoll ?? 0) + 1 })}
                  >
                    {pair.map((color) => (
                      <span
                        key={color}
                        style={{
                          display: 'inline-block',
                          width: 11,
                          height: 11,
                          background: color,
                          borderRadius: '50%',
                          marginRight: 3,
                        }}
                      />
                    ))}
                    Reroll colors
                  </button>
                )}
              </>
            )}
    <label style={label}>Weathering<select style={input} value={spec.weathering} onChange={e=>change('weathering',Number(e.target.value))}>
      {Array.from(new Set([0,10,25,40,50,75,100,spec.weathering])).sort((a,b)=>a-b).map(n=><option key={n} value={n}>{n===0?'New':n===100?'Heavy':n+'%'}</option>)}
    </select></label>
            <label style={label}>
              Seed
              <input
                style={{ ...input, width: 100 }}
                type="number"
                min={0}
                max={2147483647}
                value={spec.seed}
                onChange={(e) => change('seed', Number(e.target.value))}
              />
            </label>
            <button
              style={{ ...input, background: '#245e50', color: 'white', cursor: 'pointer', fontWeight: 700 }}
              onClick={() => apply(spec)}
            >
              Generate
            </button>
            <button style={{ ...input, cursor: 'pointer' }} onClick={() => apply({ ...spec, seed: nextSeed() })}>
              New seed
            </button>
            <button
              style={{ ...input, cursor: 'pointer' }}
              onClick={() => apply(randomSpec(spec, nextSeed()))}
            >
              Randomize size
            </button>
            <button style={{ ...input, cursor: 'pointer' }} onClick={onExport}>
              Export JSON
            </button>
            <div style={{ display: 'flex', gap: 5, alignItems: 'center', borderLeft: '1px solid #d5dce4', paddingLeft: 10 }}>
              {style === 'style-c' &&
                commercial &&
                [spec.business, spec.secondBusiness].some(
                  (b) => b && ['Ramen shop', 'Sushi bar', 'Izakaya'].includes(b)
                ) && (
                  <label style={label}>
                    Restaurant signs
                    <input
                      type="checkbox"
                      checked={spec.signage !== false}
                      onChange={(e) => apply({ ...spec, signage: e.target.checked })}
                    />
                  </label>
                )}
              <span style={{ fontSize: 10, color: '#56616d', fontWeight: 600 }}>Tokyo quick starts</span>
              <button
                style={{ ...input, cursor: 'pointer' }}
                onClick={() => {
                  onStyle('style-c');
                  apply({ ...spec, type: 'Hotel', groundFloor: 'Default', business: 'None', width: 14, depth: 13, floors: 5, roof: 'Regional' });
                }}
              >
                Hotel
              </button>
              {(['Ramen shop', 'Sushi bar', 'Izakaya'] as const).map((b) => (
                <button
                  key={b}
                  style={{ ...input, cursor: 'pointer' }}
                  onClick={() => {
                    onStyle('style-c');
                    apply({
                      ...spec,
                      type: 'Mixed-use',
                      groundFloor: 'Commercial storefront',
                      business: b,
                      floors: b === 'Ramen shop' ? 2 : 3,
                      width: b === 'Ramen shop' ? 5.5 : 6,
                      depth: 8.5,
                      roof: 'Regional',
                      weathering: b === 'Sushi bar' ? 10 : 40,
                    });
                  }}
                >
                  {b}
                </button>
              ))}
            </div>
          </>
        ) : panelMode === 'settlement' ? (
          <>
            <label style={label}>
              Scale
              <select
                aria-label="Settlement scale"
                style={input}
                value={settlementDraft.scale}
                onChange={(e) => {
                  const next = { ...settlementDraft, scale: e.target.value as SettlementScale };
                  applySettlement(next);
                }}
              >
                {SETTLEMENT_SCALES.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label style={label}>
              Region
              <select
                aria-label="Settlement region"
                style={input}
                value={style}
                onChange={(e) => {
                  const nextStyle = e.target.value as StyleKey;
                  onStyle(nextStyle);
                  applySettlement(settlementDraft, nextStyle);
                }}
              >
                <option value="style-a">French / Paris</option>
                <option value="style-b">American / SoHo</option>
                <option value="style-c">Japanese / Tokyo</option>
                <option value="style-d">New York / Midtown</option>
                <option value="style-e">California / Suburb</option>
                <option value="style-f">Indian / Mumbai</option>
                <option value="style-g">Chinese / Urban Block</option>
                <option value="style-h">Italian / Rome</option>
                <option value="style-i">Cyberpunk / Neo-Metro</option>
              </select>
            </label>
            <label style={label}>
              Size
              <select
                aria-label="Settlement size"
                style={input}
                value={settlementDraft.size}
                onChange={(e) => {
                  const next = { ...settlementDraft, size: e.target.value as SettlementSize };
                  applySettlement(next);
                }}
              >
                {SETTLEMENT_SIZES.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label style={label}>
              Pattern
              <select
                aria-label="Road pattern"
                style={input}
                value={settlementDraft.pattern}
                onChange={(e) => {
                  const next = { ...settlementDraft, pattern: e.target.value as RoadPattern };
                  applySettlement(next);
                }}
              >
                {ROAD_PATTERNS.map((v) => (
                  <option key={v} value={v}>
                    {v === 'Radial' ? 'Radial (Paris)' : v === 'Grid' ? 'Grid (NY)' : v}
                  </option>
                ))}
              </select>
            </label>
            <label style={label}>
              Density {settlementDraft.density}%
              <input
                aria-label="Building density"
                type="range"
                min={20}
                max={100}
                step={5}
                value={settlementDraft.density}
                onChange={(e) => changeSettlement('density', Number(e.target.value))}
                onMouseUp={() => applySettlement(settlementDraft)}
                onTouchEnd={() => applySettlement(settlementDraft)}
                style={{ width: 78, marginTop: 4, cursor: 'pointer' }}
              />
            </label>
            <label style={label}>
              Blocks {settlementDraft.blockSize}m
              <input
                aria-label="Block size"
                type="range"
                min={24}
                max={46}
                step={2}
                value={settlementDraft.blockSize}
                onChange={(e) => changeSettlement('blockSize', Number(e.target.value))}
                onMouseUp={() => applySettlement(settlementDraft)}
                onTouchEnd={() => applySettlement(settlementDraft)}
                style={{ width: 74, marginTop: 4, cursor: 'pointer' }}
              />
            </label>
            <label style={label}>
              Height {settlementDraft.heightScale}%
              <input
                aria-label="Height scale"
                type="range"
                min={60}
                max={160}
                step={10}
                value={settlementDraft.heightScale}
                onChange={(e) => changeSettlement('heightScale', Number(e.target.value))}
                onMouseUp={() => applySettlement(settlementDraft)}
                onTouchEnd={() => applySettlement(settlementDraft)}
                style={{ width: 72, marginTop: 4, cursor: 'pointer' }}
              />
            </label>
            <label style={{ ...label, alignItems: 'center' }}>
              River
              <input
                aria-label="Include river"
                type="checkbox"
                checked={settlementDraft.river}
                onChange={(e) => {
                  const next = { ...settlementDraft, river: e.target.checked };
                  applySettlement(next);
                }}
                style={{ width: 16, height: 16, marginTop: 4, cursor: 'pointer' }}
              />
            </label>
            <label style={{ ...label, alignItems: 'center' }}>
              Fog
              <input
                aria-label="Horizon fog"
                type="checkbox"
                checked={settlementDraft.fog}
                onChange={(e) => {
                  const next = { ...settlementDraft, fog: e.target.checked };
                  applySettlement(next);
                }}
                style={{ width: 16, height: 16, marginTop: 4, cursor: 'pointer' }}
              />
            </label>
            <label style={label}>
              Neon
              <select
                aria-label="Settlement neon"
                style={input}
                value={settlementDraft.neon}
                onChange={(e) => changeSettlement('neon', e.target.value as StreetNeonMode)}
              >
                {STREET_NEON_MODES.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label style={label}>
              Seed
              <input
                aria-label="Settlement seed"
                style={{ ...input, width: 88 }}
                type="number"
                min={0}
                max={2147483647}
                value={settlementDraft.seed}
                onChange={(e) => changeSettlement('seed', Number(e.target.value))}
              />
            </label>
            <button
              type="button"
              style={{ ...input, background: '#245e50', borderColor: '#245e50', color: '#fff', fontWeight: 700, cursor: 'pointer' }}
              onClick={() => applySettlement(settlementDraft)}
            >
              Generate
            </button>
            <button
              type="button"
              style={{ ...input, cursor: 'pointer', fontWeight: 600 }}
              onClick={() => applySettlement({ ...settlementDraft, seed: nextSeed() })}
            >
              Reroll
            </button>
            {settlement && (
              <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                <button type="button" style={{ ...input, cursor: 'pointer' }} onClick={onFrameSettlementAerial}>
                  Aerial
                </button>
                <button type="button" style={{ ...input, cursor: 'pointer' }} onClick={onFrameSettlementSquare}>
                  Square
                </button>
                {settlement.riverDef.enabled && (
                  <button type="button" style={{ ...input, cursor: 'pointer' }} onClick={onFrameSettlementRiver}>
                    River
                  </button>
                )}
                <button
                  type="button"
                  title="Drop to street level — use WASD / Arrows to walk, Q/E up/down, Shift for fast fly"
                  style={{ ...input, cursor: 'pointer', fontWeight: 600, borderColor: '#245e50', color: '#245e50' }}
                  onClick={onWalkSettlement}
                >
                  Walk (WASD)
                </button>
                <button
                  type="button"
                  title="Smooth cinematic drone fly-through — click again or drag camera to stop"
                  style={{
                    ...input,
                    cursor: 'pointer',
                    fontWeight: 700,
                    background: flyThroughActive ? '#b91c1c' : '#1e3a5f',
                    borderColor: flyThroughActive ? '#991b1b' : '#1e3a5f',
                    color: '#ffffff',
                  }}
                  onClick={onToggleFlyThrough}
                >
                  {flyThroughActive ? '■ Stop Fly-Through' : '▶ Cinematic Fly-Through'}
                </button>
              </div>
            )}
          </>
        ) : (
          <>
            <label style={label}>
              Region
              <select
                aria-label="Street region"
                style={input}
                value={style}
                onChange={(e) => {
                  const nextStyle = e.target.value as StyleKey;
                  onStyle(nextStyle);
                  if (street) applyStreet(streetDraft, nextStyle);
                }}
              >
                <option value="style-a">French / Paris</option>
                <option value="style-b">American / SoHo</option>
                <option value="style-c">Japanese / Tokyo</option>
                <option value="style-d">New York / Midtown</option>
                <option value="style-e">California / Suburb</option>
                <option value="style-f">Indian / Mumbai</option>
                <option value="style-g">Chinese / Urban Block</option>
                <option value="style-h">Italian / Rome</option>
                <option value="style-i">Cyberpunk / Neo-Metro</option>
              </select>
            </label>
            <label style={label}>
              Layout
              <select
                aria-label="Street layout"
                style={input}
                value={streetDraft.layout}
                onChange={(e) => changeStreet('layout', e.target.value as StreetLayout)}
              >
                {STREET_LAYOUTS.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label style={label}>
              {streetDraft.layout === 'Both sides' ? 'Per side' : 'Buildings'}
              <input
                aria-label="Building count"
                style={{ ...input, width: 58 }}
                type="number"
                min={2}
                max={10}
                value={streetDraft.count}
                onChange={(e) => changeStreet('count', Number(e.target.value))}
              />
            </label>
            <label style={label}>
              Spacing
              <select
                aria-label="Street spacing"
                style={input}
                value={streetDraft.density}
                onChange={(e) => changeStreet('density', e.target.value as StreetDensity)}
              >
                {STREET_DENSITIES.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label style={label}>
              District
              <select
                aria-label="Street district"
                style={input}
                value={streetDraft.district}
                onChange={(e) => changeStreet('district', e.target.value as StreetDistrict)}
              >
                {STREET_DISTRICTS.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label style={label}>
              Road (m)
              <input
                aria-label="Road width"
                style={{ ...input, width: 58 }}
                type="number"
                min={6}
                max={16}
                step={0.5}
                value={streetDraft.roadWidth}
                onChange={(e) => changeStreet('roadWidth', Number(e.target.value))}
              />
            </label>
            <label style={label}>
              Neon
              <select
                aria-label="Street neon"
                style={input}
                value={streetDraft.neon}
                onChange={(e) => changeStreet('neon', e.target.value as StreetNeonMode)}
              >
                {STREET_NEON_MODES.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label style={label}>
              Weathering %
              <input
                style={{ ...input, width: 62 }}
                type="number"
                min={0}
                max={100}
                value={streetDraft.weathering}
                onChange={(e) => changeStreet('weathering', Number(e.target.value))}
              />
            </label>
            <label style={label}>
              Seed
              <input
                aria-label="Street seed"
                style={{ ...input, width: 92 }}
                type="number"
                min={0}
                max={2147483647}
                value={streetDraft.seed}
                onChange={(e) => changeStreet('seed', Number(e.target.value))}
              />
            </label>
            <button
              style={{ ...input, background: '#245e50', color: 'white', cursor: 'pointer', fontWeight: 700 }}
              onClick={() => applyStreet(streetDraft)}
            >
              Generate street
            </button>
            <button
              style={{ ...input, cursor: 'pointer' }}
              onClick={() => applyStreet({ ...streetDraft, seed: nextSeed() })}
            >
              New seed
            </button>
            {street && (
              <>
                <button style={{ ...input, cursor: 'pointer' }} onClick={onFrameStreet} title="Frame full street overview">
                  Overview
                </button>
                <button style={{ ...input, cursor: 'pointer' }} onClick={onWalkStreet} title="Street-level eye-height perspective">
                  Street view
                </button>
                <button
                  type="button"
                  title="Smooth cinematic street fly-through — click again or drag camera to stop"
                  style={{
                    ...input,
                    cursor: 'pointer',
                    fontWeight: 700,
                    background: flyThroughActive ? '#b91c1c' : '#1e3a5f',
                    borderColor: flyThroughActive ? '#991b1b' : '#1e3a5f',
                    color: '#ffffff',
                  }}
                  onClick={onToggleFlyThrough}
                >
                  {flyThroughActive ? '■ Stop Fly-Through' : '▶ Cinematic Fly-Through'}
                </button>
              </>
            )}
            <button style={{ ...input, cursor: 'pointer' }} onClick={onExport}>
              Export JSON
            </button>

            <div style={{ display: 'flex', gap: 5, alignItems: 'center', borderLeft: '1px solid #d5dce4', paddingLeft: 10 }}>
              <span style={{ fontSize: 10, color: '#56616d', fontWeight: 600 }}>Street presets</span>
              <button
                style={{ ...input, cursor: 'pointer' }}
                onClick={() => {
                  onLighting('mood-b');
                  applyStreet(
                    {
                      seed: 24811,
                      count: 4,
                      layout: 'Both sides',
                      density: 'Attached',
                      district: 'Boulevard & hotels',
                      roadWidth: 11,
                      neon: 'Subtle',
                      weathering: 20,
                    },
                    'style-a'
                  );
                }}
              >
                Paris Boulevard
              </button>
              <button
                style={{ ...input, cursor: 'pointer' }}
                onClick={() => {
                  onLighting('mood-a');
                  applyStreet(
                    {
                      seed: 39104,
                      count: 5,
                      layout: 'Row',
                      density: 'Attached',
                      district: 'Mixed retail',
                      roadWidth: 9.5,
                      neon: 'Subtle',
                      weathering: 35,
                    },
                    'style-b'
                  );
                }}
              >
                SoHo Block
              </button>
              <button
                style={{ ...input, cursor: 'pointer' }}
                onClick={() => {
                  onLighting('mood-c');
                  applyStreet(
                    {
                      seed: 77421,
                      count: 5,
                      layout: 'Both sides',
                      density: 'Alleys',
                      district: 'Dining & nightlife',
                      roadWidth: 7.5,
                      neon: 'Vibrant',
                      weathering: 30,
                    },
                    'style-c'
                  );
                }}
              >
                Tokyo Yokocho
              </button>
              <button
                style={{ ...input, cursor: 'pointer' }}
                onClick={() => {
                  onLighting('mood-a');
                  applyStreet(
                    {
                      seed: 51920,
                      count: 4,
                      layout: 'Both sides',
                      density: 'Attached',
                      district: 'Boulevard & hotels',
                      roadWidth: 12,
                      neon: 'Subtle',
                      weathering: 20,
                    },
                    'style-d'
                  );
                }}
              >
                Midtown Avenue
              </button>
              <button
                style={{ ...input, cursor: 'pointer' }}
                onClick={() => {
                  onLighting('mood-b');
                  applyStreet(
                    {
                      seed: 64208,
                      count: 5,
                      layout: 'Row',
                      density: 'Spaced',
                      district: 'Mixed retail',
                      roadWidth: 10,
                      neon: 'Subtle',
                      weathering: 15,
                    },
                    'style-e'
                  );
                }}
              >
                California Main St
              </button>
              <button
                style={{ ...input, cursor: 'pointer' }}
                onClick={() => {
                  onLighting('mood-b');
                  applyStreet(
                    {
                      seed: 88317,
                      count: 5,
                      layout: 'Both sides',
                      density: 'Attached',
                      district: 'Mixed retail',
                      roadWidth: 9.5,
                      neon: 'Vibrant',
                      weathering: 35,
                    },
                    'style-f'
                  );
                }}
              >
                Mumbai Colaba
              </button>
              <button
                style={{ ...input, cursor: 'pointer' }}
                onClick={() => {
                  onLighting('mood-a');
                  applyStreet(
                    {
                      seed: 91204,
                      count: 4,
                      layout: 'Both sides',
                      density: 'Attached',
                      district: 'Mixed retail',
                      roadWidth: 10.5,
                      neon: 'Subtle',
                      weathering: 35,
                    },
                    'style-g'
                  );
                }}
              >
                Chinese Block
              </button>
              <button
                style={{ ...input, cursor: 'pointer' }}
                onClick={() => {
                  onLighting('mood-b');
                  applyStreet(
                    {
                      seed: 39104,
                      count: 5,
                      layout: 'Both sides',
                      density: 'Attached',
                      district: 'Dining & nightlife',
                      roadWidth: 6.5,
                      neon: 'Off',
                      weathering: 30,
                    },
                    'style-h'
                  );
                }}
              >
                Rome Trastevere
              </button>
              <button
                style={{ ...input, cursor: 'pointer' }}
                onClick={() => {
                  onLighting('mood-a');
                  applyStreet(
                    {
                      seed: 20771,
                      count: 6,
                      layout: 'Both sides',
                      density: 'Attached',
                      district: 'Dining & nightlife',
                      roadWidth: 9.5,
                      neon: 'Vibrant',
                      weathering: 35,
                    },
                    'style-i'
                  );
                }}
              >
                Cyberpunk Quay
              </button>
            </div>
          </>
        )}
      </div>

      {panelMode === 'street' && street && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            paddingTop: 6,
            borderTop: '1px solid #e2e8f0',
          }}
        >
          <div style={{ display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ fontSize: 10, fontWeight: 700, color: '#56616d', marginRight: 2 }}>
              Lots ({street.buildings.length})
            </span>
            {street.buildings.map((slot) => {
              const isSelected = slot.id === selectedBuildingId;
              return (
                <button
                  key={slot.id}
                  type="button"
                  onClick={() => {
                    if (isSelected) {
                      onSelectBuilding(null);
                    } else {
                      onSelectBuilding(slot.id);
                      onFocusBuilding(slot);
                    }
                  }}
                  style={{
                    font: 'inherit',
                    fontSize: 11,
                    fontWeight: isSelected ? 700 : 500,
                    padding: '3px 8px',
                    borderRadius: 999,
                    border: '1px solid ' + (isSelected ? '#245e50' : '#cfd7e0'),
                    background: isSelected ? '#e6f3ef' : '#fff',
                    color: isSelected ? '#16453a' : '#334155',
                    cursor: 'pointer',
                  }}
                >
                  {shortLotLabel(slot, street.layout === 'Both sides')}
                </button>
              );
            })}
          </div>

          {selectedSlot && (
            <div
              aria-label="Selected street building editor"
              style={{
                display: 'flex',
                gap: 8,
                alignItems: 'end',
                flexWrap: 'wrap',
                padding: '6px 10px',
                borderRadius: 6,
                background: '#eef4f2',
                border: '1px solid #c6dcd5',
              }}
            >
              <span style={{ fontSize: 11, fontWeight: 700, color: '#1b4b3f', alignSelf: 'center', marginRight: 2 }}>
                Edit {shortLotLabel(selectedSlot, street.layout === 'Both sides')}
              </span>
              <label style={label}>
                Type
                <select
                  style={input}
                  value={selectedSlot.spec.type}
                  onChange={(e) => {
                    const nextType = e.target.value as BuildingSpec['type'];
                    updateSlot((s) => ({
                      ...s,
                      type: nextType,
                      groundFloor: 'Default',
                      business: defaultTenant(nextType),
                      secondBusiness: undefined,
                    }));
                  }}
                >
                  {BUILDING_TYPES.map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
              <label style={label}>
                Ground floor
                <select
                  style={input}
                  value={selectedSlot.spec.groundFloor ?? 'Default'}
                  onChange={(e) => updateSlot((s) => ({ ...s, groundFloor: e.target.value as GroundFloor }))}
                >
                  {GROUND_FLOORS.filter((v) => selectedSlot.spec.type !== 'Hotel' || v !== 'Commercial storefront').map(
                    (v) => (
                      <option value={v} key={v}>
                        {v}
                      </option>
                    )
                  )}
                </select>
              </label>
              {usesTenant(selectedSlot.spec.type, selectedSlot.spec.groundFloor ?? 'Default') && (
                <label style={label}>
                  Business
                  <select
                    style={input}
                    value={selectedSlot.spec.business}
                    onChange={(e) => updateSlot((s) => ({ ...s, business: e.target.value as BuildingSpec['business'] }))}
                  >
                    {tenants.map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </label>
              )}
              {selectedSlot.spec.groundFloor === 'Multiple storefronts' && (
                <label style={label}>
                  Second business
                  <select
                    style={input}
                    value={selectedSlot.spec.secondBusiness ?? 'Bakery'}
                    onChange={(e) =>
                      updateSlot((s) => ({ ...s, secondBusiness: e.target.value as BuildingSpec['business'] }))
                    }
                  >
                    {tenants.map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </label>
              )}
              <label style={label}>
                Floors
                <input
                  style={{ ...input, width: 52 }}
                  type="number"
                  min={1}
                  max={12}
                  disabled={isSingleStory(selectedSlot.spec.type)}
                  value={isSingleStory(selectedSlot.spec.type) ? 1 : selectedSlot.spec.floors}
                  onChange={(e) => updateSlot((s) => ({ ...s, floors: Number(e.target.value) }))}
                />
              </label>
              <label style={label}>
                Width (m)
                <input
                  style={{ ...input, width: 58 }}
                  type="number"
                  min={minFrontage(selectedSlot.spec.type, selectedSlot.spec.groundFloor ?? 'Default')}
                  max={24}
                  step={0.5}
                  value={selectedSlot.spec.width}
                  onChange={(e) => updateSlot((s) => ({ ...s, width: Number(e.target.value) }))}
                />
              </label>
              <label style={label}>
                Depth (m)
                <input
                  style={{ ...input, width: 58 }}
                  type="number"
                  min={4}
                  max={24}
                  step={0.5}
                  value={selectedSlot.spec.depth}
                  onChange={(e) => updateSlot((s) => ({ ...s, depth: Number(e.target.value) }))}
                />
              </label>
              <label style={label}>
                Roof
                <select
                  style={input}
                  value={selectedSlot.spec.roof}
                  onChange={(e) => updateSlot((s) => ({ ...s, roof: e.target.value as BuildingSpec['roof'] }))}
                >
                  {['Regional', 'Flat', 'Gabled'].map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
              <label style={label}>
                Neon
                <select
                  style={input}
                  value={selectedSlot.spec.neon ?? 'Off'}
                  onChange={(e) => updateSlot((s) => ({ ...s, neon: e.target.value as BuildingSpec['neon'] }))}
                >
                  {NEON_STYLES.map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
              <button
                style={{ ...input, cursor: 'pointer' }}
                onClick={() => onFocusBuilding(selectedSlot)}
              >
                Focus
              </button>
              <button
                style={{ ...input, cursor: 'pointer' }}
                onClick={() => {
                  const updated = rerollStreetBuilding(street, selectedSlot.id, style, nextSeed());
                  onGenerateStreet(updated, false);
                }}
              >
                Reroll lot
              </button>
              <button
                style={{ ...input, cursor: 'pointer' }}
                onClick={() => onSelectBuilding(null)}
              >
                Close
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
