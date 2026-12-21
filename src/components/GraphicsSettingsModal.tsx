import { useEffect, useState } from 'react';
import { MonitorCog, Moon, RotateCcw, Sun, Sunrise, X } from 'lucide-react';
import {
  type CameraSettings,
  DEFAULT_CAMERA_SETTINGS,
  DEFAULT_ENVIRONMENT_COLORS,
  DEFAULT_GRAPHICS_SETTINGS,
  type DrawDistanceLevel,
  type EnvironmentColors,
  GRAPHICS_PRESETS,
  type GraphicsPreset,
  type GraphicsSettings,
  type ParticleLevel,
  type ShadowQuality,
  type TimeOfDay,
} from '../game/types';

interface GraphicsSettingsModalProps {
  open: boolean;
  settings: GraphicsSettings;
  cameraSettings: CameraSettings;
  onApply: (next: GraphicsSettings) => void;
  onPreview?: (next: GraphicsSettings) => void;
  onChangeCamera: (next: CameraSettings) => void;
  onResetCamera: () => void;
  onCancel?: () => void;
}

type SettingsTab = 'quality' | 'lighting' | 'colors' | 'camera';

const PRESET_LIST: Array<{ id: GraphicsPreset; label: string; hint: string }> = [
  { id: 'low', label: 'Low', hint: 'Max FPS' },
  { id: 'medium', label: 'Medium', hint: 'Balanced' },
  { id: 'high', label: 'High', hint: 'Sharp' },
  { id: 'ultra', label: 'Ultra', hint: 'Best' },
];

const DRAW_LIST: Array<{ id: DrawDistanceLevel; label: string }> = [
  { id: 'near', label: 'Near' },
  { id: 'normal', label: 'Normal' },
  { id: 'far', label: 'Far' },
];

const PARTICLE_LIST: Array<{ id: ParticleLevel; label: string }> = [
  { id: 'low', label: 'Low' },
  { id: 'normal', label: 'Normal' },
  { id: 'high', label: 'High' },
];

const SHADOW_LIST: Array<{ id: ShadowQuality; label: string }> = [
  { id: 'off', label: 'Off' },
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Med' },
  { id: 'high', label: 'High' },
];

const COLOR_FIELDS: Array<{ key: keyof EnvironmentColors; label: string }> = [
  { key: 'grass', label: 'Grass' },
  { key: 'terrain', label: 'Terrain & Soil' },
  { key: 'road', label: 'Road Asphalt' },
  { key: 'sky', label: 'Sky' },
  { key: 'fog', label: 'Distance Fog' },
  { key: 'building', label: 'Buildings' },
];

function cloneSettings(s: GraphicsSettings): GraphicsSettings {
  return {
    ...s,
    colors: {
      ...DEFAULT_ENVIRONMENT_COLORS,
      ...(s.colors ?? {}),
    },
  };
}

export function GraphicsSettingsModal({
  open,
  settings,
  cameraSettings,
  onApply,
  onPreview,
  onChangeCamera,
  onResetCamera,
  onCancel,
}: GraphicsSettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>('quality');
  const [draft, setDraft] = useState<GraphicsSettings>(() => cloneSettings(settings));

  useEffect(() => {
    if (open) {
      setDraft(cloneSettings(settings));
    }
  }, [open, settings]);

  if (!open) return null;

  const updateDraft = (next: GraphicsSettings) => {
    const cloned = cloneSettings(next);
    setDraft(cloned);
    onPreview?.(cloned);
  };

  const setPreset = (preset: GraphicsPreset) => {
    updateDraft({
      ...draft,
      ...GRAPHICS_PRESETS[preset],
      preset,
    });
  };

  const setTimeOfDay = (timeOfDay: TimeOfDay) => {
    updateDraft({ ...draft, timeOfDay });
  };

  const setColor = (key: keyof EnvironmentColors, value: string) => {
    updateDraft({
      ...draft,
      colors: {
        ...draft.colors,
        [key]: value,
      },
    });
  };

  const handleReset = () => {
    if (tab === 'camera') {
      onResetCamera();
      return;
    }
    const reset = cloneSettings(DEFAULT_GRAPHICS_SETTINGS);
    setDraft(reset);
    onPreview?.(reset);
  };

  const handleCancel = () => {
    onCancel?.();
  };

  const handleApply = () => {
    onApply(cloneSettings(draft));
  };

  const aaChanged = draft.antialiasing !== settings.antialiasing;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center sm:justify-end p-3 sm:p-5 bg-black/30">
      <div className="hud-surface-strong rounded-lg w-full max-w-[368px] max-h-[92vh] flex flex-col border border-white/15 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-white/10 shrink-0">
          <div className="flex items-center gap-2">
            <MonitorCog className="w-5 h-5 text-amber-400" />
            <h2 className="font-display font-bold text-lg tracking-wide text-white leading-none">
              Graphics &amp; Camera
            </h2>
          </div>
          <button
            type="button"
            onClick={handleCancel}
            aria-label="Close graphics settings"
            className="rounded p-1 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="grid grid-cols-4 gap-1 px-4 pt-3 shrink-0">
          {(
            [
              { id: 'quality', label: 'Quality' },
              { id: 'lighting', label: 'Lighting' },
              { id: 'colors', label: 'Colors' },
              { id: 'camera', label: 'Camera' },
            ] as const
          ).map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`rounded py-1.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-amber-400 text-slate-950'
                    : 'bg-white/10 text-slate-200 hover:bg-white/15'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-3.5">
          {tab === 'quality' && (
            <>
              <div>
                <div className="text-[11px] font-medium text-slate-300 mb-1.5">Quality Preset</div>
                <div className="grid grid-cols-4 gap-1.5">
                  {PRESET_LIST.map((p) => {
                    const active = draft.preset === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setPreset(p.id)}
                        className={`rounded py-1.5 text-center transition-colors cursor-pointer ${
                          active
                            ? 'bg-amber-400 text-slate-950'
                            : 'bg-white/10 text-slate-200 hover:bg-white/15'
                        }`}
                      >
                        <div className="text-xs font-bold leading-tight">{p.label}</div>
                        <div
                          className={`text-[9px] leading-tight mt-0.5 ${
                            active ? 'text-slate-900/80' : 'text-slate-400'
                          }`}
                        >
                          {p.hint}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="font-medium text-slate-300">Resolution Scale</span>
                  <span className="font-mono-num font-bold text-amber-400">
                    {Math.round(draft.resolutionScale * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={60}
                  max={100}
                  step={5}
                  value={Math.round(draft.resolutionScale * 100)}
                  onChange={(e) =>
                    updateDraft({
                      ...draft,
                      resolutionScale: Number(e.target.value) / 100,
                    })
                  }
                  className="w-full accent-amber-400 cursor-pointer"
                />
              </div>

              <div>
                <div className="text-[11px] font-medium text-slate-300 mb-1.5">Shadow Quality</div>
                <div className="grid grid-cols-4 gap-1.5">
                  {SHADOW_LIST.map((s) => {
                    const effective = !draft.shadows ? 'off' : draft.shadowQuality;
                    const active = effective === s.id;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() =>
                          updateDraft({
                            ...draft,
                            shadows: s.id !== 'off',
                            shadowQuality: s.id,
                          })
                        }
                        className={`rounded py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                          active
                            ? 'bg-sky-400 text-slate-950'
                            : 'bg-white/10 text-slate-200 hover:bg-white/15'
                        }`}
                      >
                        {s.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <div className="text-[11px] font-medium text-slate-300 mb-1.5">Draw Distance</div>
                  <div className="grid grid-cols-3 gap-1">
                    {DRAW_LIST.map((d) => {
                      const active = draft.drawDistance === d.id;
                      return (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => updateDraft({ ...draft, drawDistance: d.id })}
                          className={`rounded py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                            active
                              ? 'bg-sky-400 text-slate-950'
                              : 'bg-white/10 text-slate-200 hover:bg-white/15'
                          }`}
                        >
                          {d.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-medium text-slate-300 mb-1.5">Particles</div>
                  <div className="grid grid-cols-3 gap-1">
                    {PARTICLE_LIST.map((p) => {
                      const active = draft.particles === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => updateDraft({ ...draft, particles: p.id })}
                          className={`rounded py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                            active
                              ? 'bg-sky-400 text-slate-950'
                              : 'bg-white/10 text-slate-200 hover:bg-white/15'
                          }`}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-0.5">
                <ToggleButton
                  label="Ambient Occlusion"
                  active={draft.ambientOcclusion}
                  onClick={() =>
                    updateDraft({ ...draft, ambientOcclusion: !draft.ambientOcclusion })
                  }
                />
                <ToggleButton
                  label="Water Reflections"
                  active={draft.waterReflections}
                  onClick={() =>
                    updateDraft({ ...draft, waterReflections: !draft.waterReflections })
                  }
                />
                <ToggleButton
                  label="Bloom Glow"
                  active={draft.bloom}
                  onClick={() => updateDraft({ ...draft, bloom: !draft.bloom })}
                />
                <ToggleButton
                  label="Anti-Aliasing"
                  active={draft.antialiasing}
                  onClick={() => updateDraft({ ...draft, antialiasing: !draft.antialiasing })}
                  hint="reload"
                />
              </div>

              {aaChanged && (
                <p className="text-[10px] text-amber-300/90 leading-snug">
                  Anti-aliasing change takes full effect after refreshing the page.
                </p>
              )}

              <ToggleButton
                label="Show FPS Counter"
                active={draft.showFps}
                onClick={() => updateDraft({ ...draft, showFps: !draft.showFps })}
                accent="amber"
                fullWidth
              />
            </>
          )}

          {tab === 'lighting' && (
            <>
              <div>
                <div className="text-[11px] font-medium text-slate-300 mb-1.5">Time of Day</div>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setTimeOfDay('day')}
                    className={`flex flex-col items-center gap-1 rounded py-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                      draft.timeOfDay === 'day'
                        ? 'bg-amber-400 text-slate-950'
                        : 'bg-white/10 text-slate-200 hover:bg-white/15'
                    }`}
                  >
                    <Sun className="w-4 h-4" />
                    Day
                  </button>
                  <button
                    type="button"
                    onClick={() => setTimeOfDay('sunset')}
                    className={`flex flex-col items-center gap-1 rounded py-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                      draft.timeOfDay === 'sunset'
                        ? 'bg-orange-400 text-slate-950'
                        : 'bg-white/10 text-slate-200 hover:bg-white/15'
                    }`}
                  >
                    <Sunrise className="w-4 h-4" />
                    Sunset
                  </button>
                  <button
                    type="button"
                    onClick={() => setTimeOfDay('night')}
                    className={`flex flex-col items-center gap-1 rounded py-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                      draft.timeOfDay === 'night'
                        ? 'bg-sky-400 text-slate-950'
                        : 'bg-white/10 text-slate-200 hover:bg-white/15'
                    }`}
                  >
                    <Moon className="w-4 h-4" />
                    Night
                  </button>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="font-medium text-slate-300">Brightness / Exposure</span>
                  <span className="font-mono-num font-bold text-amber-400">
                    {Math.round(draft.exposure * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={55}
                  max={135}
                  step={5}
                  value={Math.round(draft.exposure * 100)}
                  onChange={(e) =>
                    updateDraft({ ...draft, exposure: Number(e.target.value) / 100 })
                  }
                  className="w-full accent-amber-400 cursor-pointer"
                />
                <div className="flex justify-between text-[10px] text-slate-400 mt-0.5">
                  <span>Darker</span>
                  <span>Balanced</span>
                  <span>Brighter</span>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="font-medium text-slate-300">Distance Fog</span>
                  <span className="font-mono-num font-bold text-sky-300">
                    {Math.round(draft.fogDensity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={2}
                  value={Math.round(draft.fogDensity * 100)}
                  onChange={(e) =>
                    updateDraft({ ...draft, fogDensity: Number(e.target.value) / 100 })
                  }
                  className="w-full accent-sky-400 cursor-pointer"
                />
                <div className="flex justify-between text-[10px] text-slate-400 mt-0.5">
                  <span>Clear</span>
                  <span>Natural</span>
                  <span>Heavy Haze</span>
                </div>
              </div>

              <p className="text-[11px] text-slate-300/80 leading-relaxed pt-1 border-t border-white/10">
                Changes preview live on the map. Click Apply to save your lighting setup.
              </p>
            </>
          )}

          {tab === 'colors' && (
            <div className="space-y-2">
              {COLOR_FIELDS.map(({ key, label }) => {
                const value = draft.colors[key];
                const isDefault =
                  value.toLowerCase() === DEFAULT_ENVIRONMENT_COLORS[key].toLowerCase();
                return (
                  <div
                    key={key}
                    className="flex items-center justify-between gap-2 rounded bg-white/5 border border-white/10 px-2.5 py-2"
                  >
                    <label
                      htmlFor={`env-color-${key}`}
                      className="text-xs font-medium text-slate-200 cursor-pointer"
                    >
                      {label}
                    </label>
                    <div className="flex items-center gap-2">
                      <span className="font-mono-num text-[10px] text-slate-400 uppercase">
                        {value}
                      </span>
                      <input
                        id={`env-color-${key}`}
                        type="color"
                        value={value}
                        onChange={(e) => setColor(key, e.target.value)}
                        className="w-8 h-6 rounded border border-white/20 bg-transparent cursor-pointer"
                      />
                      <button
                        type="button"
                        disabled={isDefault}
                        onClick={() => setColor(key, DEFAULT_ENVIRONMENT_COLORS[key])}
                        title={`Reset ${label}`}
                        aria-label={`Reset ${label} color`}
                        className={`p-1 rounded transition-colors ${
                          isDefault
                            ? 'text-slate-600 cursor-default'
                            : 'text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer'
                        }`}
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
              <p className="text-[10px] text-slate-400 leading-snug pt-1">
                Default colors match realistic daylight grass, soil, asphalt, sky, fog, and weathered concrete.
              </p>
            </div>
          )}

          {tab === 'camera' && (
            <div className="space-y-4">
              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="font-medium text-slate-300">Chase Distance</span>
                  <span className="font-mono-num font-bold text-amber-400">
                    {cameraSettings.distance.toFixed(1)} m
                  </span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={16}
                  step={0.2}
                  value={cameraSettings.distance}
                  onChange={(e) =>
                    onChangeCamera({ ...cameraSettings, distance: Number(e.target.value) })
                  }
                  className="w-full accent-amber-400 cursor-pointer"
                />
                <div className="flex justify-between text-[10px] text-slate-400 mt-0.5">
                  <span>Close (5m)</span>
                  <span>Default ({DEFAULT_CAMERA_SETTINGS.distance}m)</span>
                  <span>Far (16m)</span>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="font-medium text-slate-300">Camera Height</span>
                  <span className="font-mono-num font-bold text-sky-300">
                    {cameraSettings.height.toFixed(1)} m
                  </span>
                </div>
                <input
                  type="range"
                  min={2}
                  max={8}
                  step={0.2}
                  value={cameraSettings.height}
                  onChange={(e) =>
                    onChangeCamera({ ...cameraSettings, height: Number(e.target.value) })
                  }
                  className="w-full accent-sky-400 cursor-pointer"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="font-medium text-slate-300">Vertical Angle</span>
                  <span className="font-mono-num font-bold text-sky-300">
                    {cameraSettings.angleDeg > 0 ? '+' : ''}
                    {cameraSettings.angleDeg}°
                  </span>
                </div>
                <input
                  type="range"
                  min={-12}
                  max={24}
                  step={1}
                  value={cameraSettings.angleDeg}
                  onChange={(e) =>
                    onChangeCamera({ ...cameraSettings, angleDeg: Number(e.target.value) })
                  }
                  className="w-full accent-sky-400 cursor-pointer"
                />
                <div className="flex justify-between text-[10px] text-slate-400 mt-0.5">
                  <span>Lower</span>
                  <span>Level</span>
                  <span>Overhead</span>
                </div>
              </div>

              <ToggleButton
                label="Bump & Impact Shake"
                active={cameraSettings.shakeEnabled}
                onClick={() =>
                  onChangeCamera({ ...cameraSettings, shakeEnabled: !cameraSettings.shakeEnabled })
                }
                fullWidth
              />

              <button
                type="button"
                onClick={onResetCamera}
                className="w-full flex items-center justify-center gap-1.5 rounded-md py-2 text-xs font-semibold text-sky-200 bg-sky-500/20 border border-sky-400/40 hover:bg-sky-500/30 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Chase Camera (V)
              </button>

              <p className="text-[10px] text-slate-400 leading-snug">
                Press <strong className="text-slate-200">C</strong> to cycle views (3rd Person / Close Rear / Wide Far / Hood) or <strong className="text-slate-200">V</strong> anytime while driving to re-center.
              </p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center gap-2 px-4 py-3 border-t border-white/10 shrink-0 bg-black/20">
          <button
            type="button"
            onClick={handleReset}
            className="flex items-center gap-1 rounded-md px-2.5 py-2 text-xs font-semibold text-slate-200 bg-white/10 hover:bg-white/15 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>
          <button
            type="button"
            onClick={handleCancel}
            className="flex-1 rounded-md py-2 text-xs font-semibold text-slate-200 bg-white/10 hover:bg-white/15 transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleApply}
            className="flex-1 rounded-md py-2 font-display font-bold text-sm tracking-wide text-slate-950 bg-amber-400 hover:bg-amber-300 transition-colors cursor-pointer"
          >
            Apply
          </button>
        </div>
      </div>
    </div>
  );
}

interface ToggleButtonProps {
  label: string;
  active: boolean;
  onClick: () => void;
  hint?: string;
  accent?: 'emerald' | 'amber';
  fullWidth?: boolean;
}

function ToggleButton({
  label,
  active,
  onClick,
  hint,
  accent = 'emerald',
  fullWidth = false,
}: ToggleButtonProps) {
  const activeStyle =
    accent === 'amber'
      ? 'bg-amber-400/20 border-amber-400/60 text-amber-200'
      : 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200';
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded py-2 px-2.5 text-[11px] font-semibold border transition-colors cursor-pointer flex items-center justify-between gap-1 ${
        fullWidth ? 'w-full' : ''
      } ${active ? activeStyle : 'bg-white/5 border-white/10 text-slate-400 hover:text-slate-200'}`}
    >
      <span className="truncate">
        {label}
        {hint ? <span className="text-[9px] opacity-70 ml-1">({hint})</span> : null}
      </span>
      <span className="text-[10px] font-bold uppercase shrink-0">{active ? 'On' : 'Off'}</span>
    </button>
  );
}
