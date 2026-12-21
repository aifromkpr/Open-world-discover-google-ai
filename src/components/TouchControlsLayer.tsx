import { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, RotateCcw, Check } from 'lucide-react';
import {
  DEFAULT_TOUCH_LAYOUT,
  type InputState,
  type TouchControlId,
  type TouchLayoutConfig,
} from '../game/types';

interface TouchControlsLayerProps {
  layout: TouchLayoutConfig;
  editMode: boolean;
  onChangeLayout: (next: TouchLayoutConfig) => void;
  onExitEdit: () => void;
  onTouchInput: (partial: Partial<InputState>) => void;
}

const CONTROL_LABELS: Record<TouchControlId, string> = {
  left: 'Steer Left',
  right: 'Steer Right',
  drift: 'Drift',
  brake: 'Brake / Rev',
  gas: 'Gas',
};

const CONTROL_IDS: TouchControlId[] = ['left', 'right', 'drift', 'brake', 'gas'];

export function TouchControlsLayer({
  layout,
  editMode,
  onChangeLayout,
  onExitEdit,
  onTouchInput,
}: TouchControlsLayerProps) {
  const [selected, setSelected] = useState<TouchControlId>('gas');
  const dragRef = useRef<{
    id: TouchControlId;
    startX: number;
    startY: number;
    origXPct: number;
    origYPct: number;
  } | null>(null);

  const selectedSlot = layout.slots[selected];

  const handleDragStart = (id: TouchControlId, e: React.PointerEvent<HTMLButtonElement>) => {
    if (!editMode) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setSelected(id);
    dragRef.current = {
      id,
      startX: e.clientX,
      startY: e.clientY,
      origXPct: layout.slots[id].xPct,
      origYPct: layout.slots[id].yPct,
    };
  };

  const handleDragMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!editMode || !drag) return;
    e.preventDefault();
    const dxPct = ((e.clientX - drag.startX) / Math.max(1, window.innerWidth)) * 100;
    const dyPct = ((e.clientY - drag.startY) / Math.max(1, window.innerHeight)) * 100;
    const xPct = Math.max(4, Math.min(96, drag.origXPct + dxPct));
    const yPct = Math.max(14, Math.min(92, drag.origYPct + dyPct));
    onChangeLayout({
      ...layout,
      slots: {
        ...layout.slots,
        [drag.id]: {
          ...layout.slots[drag.id],
          xPct,
          yPct,
        },
      },
    });
  };

  const handleDragEnd = () => {
    dragRef.current = null;
  };

  const handleScaleChange = (val: number) => {
    onChangeLayout({
      ...layout,
      slots: {
        ...layout.slots,
        [selected]: {
          ...layout.slots[selected],
          scale: val,
        },
      },
    });
  };

  const handleOpacityChange = (val: number) => {
    onChangeLayout({
      ...layout,
      opacity: val,
    });
  };

  const handleReset = () => {
    onChangeLayout({
      opacity: DEFAULT_TOUCH_LAYOUT.opacity,
      slots: {
        left: { ...DEFAULT_TOUCH_LAYOUT.slots.left },
        right: { ...DEFAULT_TOUCH_LAYOUT.slots.right },
        drift: { ...DEFAULT_TOUCH_LAYOUT.slots.drift },
        brake: { ...DEFAULT_TOUCH_LAYOUT.slots.brake },
        gas: { ...DEFAULT_TOUCH_LAYOUT.slots.gas },
      },
    });
  };

  const renderControlButton = (id: TouchControlId) => {
    const slot = layout.slots[id];
    const isSelected = editMode && selected === id;
    const isGas = id === 'gas';
    const isBrake = id === 'brake';
    const isDrift = id === 'drift';

    const baseClasses = isGas
      ? 'h-[88px] w-[64px] font-display font-extrabold text-base tracking-wide text-slate-950 bg-amber-400 active:bg-amber-300'
      : isBrake
      ? 'h-[62px] w-[62px] font-display font-bold text-xs tracking-wide text-red-200 border border-red-400/50 bg-[#14171d]/90 active:bg-red-500 active:text-white'
      : isDrift
      ? 'h-[62px] w-[62px] font-display font-bold text-xs tracking-wide text-amber-300 border border-amber-400/55 bg-[#14171d]/90 active:bg-amber-400 active:text-slate-950'
      : 'h-[64px] w-[64px] hud-surface-strong active:bg-white/25 text-white';

    return (
      <button
        key={id}
        type="button"
        aria-label={CONTROL_LABELS[id]}
        style={{
          position: 'fixed',
          left: `${slot.xPct}%`,
          top: `${slot.yPct}%`,
          transform: `translate(-50%, -50%) scale(${slot.scale})`,
          opacity: editMode ? 0.96 : layout.opacity,
          outline: editMode
            ? isSelected
              ? '2px dashed #fbbf24'
              : '1px dashed rgba(255,255,255,0.45)'
            : 'none',
          outlineOffset: '4px',
        }}
        className={`touch-control pointer-events-auto rounded-xl flex items-center justify-center transition-colors select-none ${
          editMode ? 'cursor-grab active:cursor-grabbing' : ''
        } ${baseClasses}`}
        onPointerDown={(e) => {
          if (editMode) {
            handleDragStart(id, e);
            return;
          }
          e.currentTarget.setPointerCapture(e.pointerId);
          if (id === 'left') onTouchInput({ left: true });
          else if (id === 'right') onTouchInput({ right: true });
          else if (id === 'drift') onTouchInput({ handbrake: true });
          else if (id === 'brake') onTouchInput({ backward: true });
          else if (id === 'gas') onTouchInput({ forward: true });
        }}
        onPointerMove={handleDragMove}
        onPointerUp={() => {
          if (editMode) {
            handleDragEnd();
            return;
          }
          if (id === 'left') onTouchInput({ left: false });
          else if (id === 'right') onTouchInput({ right: false });
          else if (id === 'drift') onTouchInput({ handbrake: false });
          else if (id === 'brake') onTouchInput({ backward: false });
          else if (id === 'gas') onTouchInput({ forward: false });
        }}
        onPointerCancel={() => {
          if (editMode) {
            handleDragEnd();
            return;
          }
          if (id === 'left') onTouchInput({ left: false });
          else if (id === 'right') onTouchInput({ right: false });
          else if (id === 'drift') onTouchInput({ handbrake: false });
          else if (id === 'brake') onTouchInput({ backward: false });
          else if (id === 'gas') onTouchInput({ forward: false });
        }}
      >
        {id === 'left' && <ChevronLeft className="w-8 h-8" />}
        {id === 'right' && <ChevronRight className="w-8 h-8" />}
        {id === 'drift' && 'DRIFT'}
        {id === 'brake' && 'BRAKE'}
        {id === 'gas' && 'GAS'}
      </button>
    );
  };

  return (
    <div className={`fixed inset-0 pointer-events-none ${editMode ? 'z-40 bg-black/45' : 'z-20'}`}>
      {/* Top Toolbar when in Customize Controls mode */}
      {editMode && (
        <div className="pointer-events-auto fixed top-3 left-1/2 -translate-x-1/2 hud-surface-strong rounded-lg px-4 py-2.5 border border-amber-400/50 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 max-w-[96vw]">
          <div className="text-xs font-medium text-white whitespace-nowrap">
            Drag buttons · Selected:{' '}
            <span className="text-amber-400 font-bold">{CONTROL_LABELS[selected]}</span>
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-200 whitespace-nowrap">
            <span>Size</span>
            <input
              type="range"
              min={0.65}
              max={1.45}
              step={0.05}
              value={selectedSlot.scale}
              onChange={(e) => handleScaleChange(parseFloat(e.target.value))}
              className="w-24 accent-amber-400 cursor-pointer"
            />
            <span className="font-mono-num w-9 text-right text-amber-300">
              {Math.round(selectedSlot.scale * 100)}%
            </span>
          </label>

          <label className="flex items-center gap-2 text-xs text-slate-200 whitespace-nowrap">
            <span>Opacity</span>
            <input
              type="range"
              min={0.45}
              max={1.0}
              step={0.05}
              value={layout.opacity}
              onChange={(e) => handleOpacityChange(parseFloat(e.target.value))}
              className="w-20 accent-amber-400 cursor-pointer"
            />
            <span className="font-mono-num w-9 text-right text-slate-300">
              {Math.round(layout.opacity * 100)}%
            </span>
          </label>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleReset}
              className="flex items-center gap-1 rounded px-2.5 py-1.5 text-xs font-medium text-slate-200 bg-white/10 hover:bg-white/20 cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset
            </button>
            <button
              type="button"
              onClick={onExitEdit}
              className="flex items-center gap-1 rounded px-3 py-1.5 text-xs font-bold text-slate-950 bg-amber-400 hover:bg-amber-300 cursor-pointer whitespace-nowrap"
            >
              <Check className="w-3.5 h-3.5" />
              Save
            </button>
          </div>
        </div>
      )}

      {CONTROL_IDS.map((id) => renderControlButton(id))}
    </div>
  );
}
