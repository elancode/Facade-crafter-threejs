import React from 'react';
import { Boxes, Crosshair, Link2, RotateCcw, RotateCw, Unlink2 } from 'lucide-react';
import { MetricItem, ProjectConfig } from '../core/types';
import { WeaponPreset } from '../weapons/types';

export type AppMode = 'architecture' | 'weapons';

interface TopBarProps {
  config: ProjectConfig;
  appMode: AppMode;
  onChangeAppMode: (mode: AppMode) => void;
  activePreset: string | null;
  weaponPresets: WeaponPreset[];
  activeWeaponPreset: string | null;
  metrics: MetricItem[];
  cameraSync: boolean;
  weaponTurntable: boolean;
  onSelectPreset: (presetId: string) => void;
  onSelectWeaponPreset: (presetId: string) => void;
  onToggleCameraSync: () => void;
  onToggleWeaponTurntable: () => void;
  onResetCamera: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  config,
  appMode,
  onChangeAppMode,
  activePreset,
  weaponPresets,
  activeWeaponPreset,
  metrics,
  cameraSync,
  weaponTurntable,
  onSelectPreset,
  onSelectWeaponPreset,
  onToggleCameraSync,
  onToggleWeaponTurntable,
  onResetCamera,
}) => {
  const isWeapons = appMode === 'weapons';

  return (
    <header className="top-bar">
      <div className="brand">
        <div className={`brand-mark ${isWeapons ? 'weapons' : ''}`}>
          {isWeapons ? <Crosshair size={15} /> : <Boxes size={16} />}
        </div>
        <span className="brand-title">{isWeapons ? 'Weapon Forge' : config.name}</span>

        <div className="app-mode-switcher" role="tablist" aria-label="Workspace mode">
          <button
            type="button"
            role="tab"
            aria-selected={!isWeapons}
            className={`app-mode-btn ${!isWeapons ? 'active' : ''}`}
            onClick={() => onChangeAppMode('architecture')}
          >
            <Boxes size={12} />
            <span>Architecture</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={isWeapons}
            className={`app-mode-btn ${isWeapons ? 'active weapons' : ''}`}
            onClick={() => onChangeAppMode('weapons')}
          >
            <Crosshair size={12} />
            <span>UE5 Weapons</span>
          </button>
        </div>
      </div>

      {isWeapons ? (
        <div className="preset-group weapon-preset-strip" role="group" aria-label="Weapon Presets">
          {(
            [
              ['tactical-carbine', 'Rifle'],
              ['scifi-railgun', 'Railgun'],
              ['rpg-7-launcher', 'RPG'],
              ['precision-sniper', 'Sniper'],
              ['cyber-katana', 'Katana'],
              ['nordic-battle-axe', 'Axe'],
            ] as const
          ).map(([id, chipLabel]) => {
            const preset = weaponPresets.find((p) => p.id === id);
            return (
              <button
                key={id}
                type="button"
                className={`preset-btn ${activeWeaponPreset === id ? 'active' : ''}`}
                onClick={() => onSelectWeaponPreset(id)}
                title={preset?.label ?? chipLabel}
              >
                {chipLabel}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="preset-group" role="group" aria-label="Massing Presets">
          {config.presets.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`preset-btn ${activePreset === p.id ? 'active' : ''}`}
              onClick={() => onSelectPreset(p.id)}
            >
              {p.label}
            </button>
          ))}
        </div>
      )}

      <div className="stats-strip" aria-label="Live Metrics">
        {metrics.map((m, idx) => (
          <React.Fragment key={m.label}>
            {idx > 0 && <div className="stat-divider" />}
            <div className="stat-item">
              <span className="stat-label">{m.label}</span>
              <span className="stat-value">{m.value}</span>
            </div>
          </React.Fragment>
        ))}
      </div>

      <div className="header-actions">
        {isWeapons ? (
          <button
            type="button"
            className={`icon-pill-btn ${weaponTurntable ? 'active' : ''}`}
            onClick={onToggleWeaponTurntable}
            title="Toggle turntable auto-rotation"
          >
            <RotateCw size={13} />
            <span>Turntable</span>
          </button>
        ) : (
          <button
            type="button"
            className={`icon-pill-btn ${cameraSync ? 'active' : ''}`}
            onClick={onToggleCameraSync}
            title="Synchronize camera orbit between CAD and PBR views"
          >
            {cameraSync ? <Link2 size={14} /> : <Unlink2 size={14} />}
            <span>Sync Views</span>
          </button>
        )}
        <button
          type="button"
          className="icon-pill-btn"
          onClick={onResetCamera}
          title={isWeapons ? 'Reset weapon studio camera' : 'Reset camera angle on both viewports'}
        >
          <RotateCcw size={13} />
          <span>Reset Cam</span>
        </button>
      </div>
    </header>
  );
};
