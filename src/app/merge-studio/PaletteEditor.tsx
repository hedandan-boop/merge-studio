"use client";

import { HexColorPicker } from "react-colorful";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPaletteStop } from "./helpers";
import { PaletteBand } from "./types";

type DragState = {
  bandId: string;
  dividerIndex: number;
  startX: number;
  barWidth: number;
  leftRatio: number;
  rightRatio: number;
} | null;

function buildDropperCursor(color?: string | null): string {
  const tubeFill = color ? color.replace("#", "%23") : "none";
  const tubeStroke = color ? "white" : "%23555";
  const svg = [
    "<svg xmlns='http://www.w3.org/2000/svg' width='28' height='28'>",
    "<g stroke='white' stroke-width='3.5' fill='none' stroke-linejoin='round' stroke-linecap='round'>",
    "<path d='M1 27L5 21L10 25Z'/>",
    "<path d='M5 21L13 13L18 17L10 25Z'/>",
    "<path d='M13 13Q17 7 22 12Q20 18 18 17'/>",
    "</g>",
    "<path d='M1 27L5 21L10 25Z' fill='%23444' stroke='%23333' stroke-width='0.8' stroke-linejoin='round'/>",
    `<path d='M5 21L13 13L18 17L10 25Z' fill='${tubeFill}' stroke='${tubeStroke}' stroke-width='1' stroke-linejoin='round'/>`,
    color ? "<path d='M5 21L13 13L18 17L10 25Z' fill='none' stroke='%23333' stroke-width='0.6' stroke-linejoin='round'/>" : "",
    "<path d='M13 13Q17 7 22 12Q20 18 18 17' fill='%23555' stroke='%23333' stroke-width='1' stroke-linejoin='round'/>",
    "<line x1='13' y1='13' x2='18' y2='17' stroke='%23444' stroke-width='0.8'/>",
    "<path d='M7 22L14 15' stroke='white' stroke-width='1.5' stroke-linecap='round' opacity='0.5'/>",
    "</svg>",
  ].join("");
  return `url("data:image/svg+xml,${svg}") 1 27, crosshair`;
}

const EMPTY_DROPPER = buildDropperCursor();
const filledCache = new Map<string, string>();
function getFilledDropper(color: string): string {
  let v = filledCache.get(color);
  if (!v) { v = buildDropperCursor(color); filledCache.set(color, v); }
  return v;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function normalizeHex(input: string) {
  const value = input.trim().toUpperCase();
  if (!value) return "";
  return value.startsWith("#") ? value : `#${value}`;
}

function isValidHex(input: string) {
  return /^#[0-9A-F]{6}$/.test(normalizeHex(input));
}

function splitLargestStop(stops: PaletteBand["stops"]) {
  if (stops.length >= 7) return stops;
  const next = [...stops];
  const targetIndex = next.reduce(
    (best, item, index, arr) => (item.ratio > arr[best].ratio ? index : best),
    0,
  );
  const target = next[targetIndex];
  const left = Math.max(10, Math.round(target.ratio / 2));
  const right = Math.max(10, target.ratio - left);
  next.splice(
    targetIndex,
    1,
    { ...target, ratio: left },
    createPaletteStop("#FFFFFF", right),
  );
  return next;
}

function removeStop(stops: PaletteBand["stops"], index: number) {
  if (stops.length <= 1) return stops;
  const next = [...stops];
  const removed = next[index];
  next.splice(index, 1);
  const receiverIndex = Math.max(0, index - 1);
  next[receiverIndex] = {
    ...next[receiverIndex],
    ratio: next[receiverIndex].ratio + removed.ratio,
  };
  return next;
}

export function PaletteEditor({
  bands,
  onChange,
  onBandContextMenu,
}: {
  bands: PaletteBand[];
  onChange: (bands: PaletteBand[]) => void;
  onBandContextMenu?: (e: React.MouseEvent, bandIndex: number) => void;
}) {
  const barRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const dragState = useRef<DragState>(null);
  const [activeDivider, setActiveDivider] = useState<string | null>(null);
  const [selectedStop, setSelectedStop] = useState<{ bandId: string; stopId: string } | null>(null);
  const [hexDraft, setHexDraft] = useState("");
  const [colorDrag, setColorDrag] = useState<{ bandId: string; fromIndex: number } | null>(null);
  const [colorDragOver, setColorDragOver] = useState<{ bandId: string; index: number } | null>(null);

  const [pickedColor, setPickedColor] = useState<string | null>(null);
  const [altHover, setAltHover] = useState(false);
  const [colorFlash, setColorFlash] = useState<Record<string, string>>({});
  const altHoverRef = useRef(false);
  const eyedropperBusy = useRef(false);
  const hoveredStopRef = useRef<{ bandId: string; stopId: string } | null>(null);
  const pickedColorRef = useRef<string | null>(null);
  const bandsRef = useRef(bands);
  const onChangeRef = useRef(onChange);

  useEffect(() => { setColorFlash({}); }, [bands]);

  const dropperCursor = useMemo(
    () => (pickedColor ? getFilledDropper(pickedColor) : null),
    [pickedColor],
  );

  const currentSelection = useMemo(() => {
    if (!selectedStop) return null;
    const band = bands.find((item) => item.id === selectedStop.bandId);
    const stop = band?.stops.find((item) => item.id === selectedStop.stopId);
    if (!band || !stop) return null;
    return { band, stop };
  }, [bands, selectedStop]);

  useEffect(() => {
    if (!currentSelection) {
      setHexDraft("");
      return;
    }
    setHexDraft(currentSelection.stop.color.toUpperCase());
  }, [currentSelection]);

  bandsRef.current = bands;
  onChangeRef.current = onChange;
  pickedColorRef.current = pickedColor;

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "v") {
        const picked = pickedColorRef.current;
        const target = hoveredStopRef.current;
        if (picked && target) {
          e.preventDefault();
          const next = bandsRef.current.map((item) =>
            item.id === target.bandId
              ? { ...item, stops: item.stops.map((s) => s.id === target.stopId ? { ...s, color: picked } : s) }
              : item,
          );
          setColorFlash((prev) => ({ ...prev, [target.stopId]: picked }));
          onChangeRef.current(next);
          setPickedColor(null);
        }
      }
    };
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, []);

  useEffect(() => {
    const handleMove = (event: PointerEvent) => {
      const current = dragState.current;
      if (!current) return;

      const deltaPercent = ((event.clientX - current.startX) / current.barWidth) * 100;
      const leftRatio = clamp(current.leftRatio + deltaPercent, 5, current.leftRatio + current.rightRatio - 5);
      const rightRatio = current.leftRatio + current.rightRatio - leftRatio;

      onChangeRef.current(
        bandsRef.current.map((band) => {
          if (band.id !== current.bandId) return band;
          const nextStops = [...band.stops];
          nextStops[current.dividerIndex] = {
            ...nextStops[current.dividerIndex],
            ratio: Math.round(leftRatio),
          };
          nextStops[current.dividerIndex + 1] = {
            ...nextStops[current.dividerIndex + 1],
            ratio: Math.round(rightRatio),
          };
          return { ...band, stops: nextStops };
        }),
      );
    };

    const handleUp = () => {
      dragState.current = null;
      setActiveDivider(null);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
    };
  }, []);

  return (
    <div
      className="relative grid grid-cols-1 gap-4 xl:grid-cols-3"
      onMouseMove={(e) => { if (e.altKey !== altHoverRef.current) { altHoverRef.current = e.altKey; setAltHover(e.altKey); } }}
      onMouseLeave={() => { altHoverRef.current = false; setAltHover(false); hoveredStopRef.current = null; }}
      style={altHover ? { cursor: EMPTY_DROPPER } : dropperCursor ? { cursor: dropperCursor } : undefined}
    >
      {bands.map((band) => (
        <div key={band.id} className="rounded-2xl border border-white bg-white p-4">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-medium text-slate-700">{band.label}</p>
            <button
              type="button"
              onClick={() =>
                onChange(
                  bands.map((item) =>
                    item.id === band.id ? { ...item, stops: splitLargestStop(item.stops) } : item,
                  ),
                )
              }
              className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs text-slate-600"
            >
              增加色块
            </button>
          </div>

          <div
            ref={(node) => {
              barRefs.current[band.id] = node;
            }}
            className="relative mt-4 flex h-10 overflow-hidden rounded-full border border-slate-200 bg-slate-100"
            onContextMenu={(e) => {
              if (onBandContextMenu) {
                e.preventDefault();
                e.stopPropagation();
                const bandIdx = bands.findIndex((b) => b.id === band.id);
                onBandContextMenu(e, bandIdx);
              }
            }}
          >
            {band.stops.map((stop, index) => (
              <div
                key={stop.id}
                draggable={!activeDivider && !pickedColor}
                onDragStart={(e) => {
                  if (activeDivider || e.altKey || pickedColor) { e.preventDefault(); return; }
                  setColorDrag({ bandId: band.id, fromIndex: index });
                  e.dataTransfer.effectAllowed = "move";
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setColorDragOver({ bandId: band.id, index });
                }}
                onDragEnd={() => { setColorDrag(null); setColorDragOver(null); }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (colorDrag && colorDrag.bandId === band.id && colorDrag.fromIndex !== index) {
                    onChange(
                      bands.map((b) => {
                        if (b.id !== band.id) return b;
                        const next = [...b.stops];
                        const temp = next[colorDrag.fromIndex];
                        next[colorDrag.fromIndex] = next[index];
                        next[index] = temp;
                        return { ...b, stops: next };
                      }),
                    );
                  }
                  setColorDrag(null);
                  setColorDragOver(null);
                }}
                className={`group relative flex h-full cursor-grab items-center justify-center transition active:cursor-grabbing ${
                  selectedStop?.stopId === stop.id ? "ring-2 ring-red-400 ring-inset" : ""
                } ${
                  colorDragOver?.bandId === band.id && colorDragOver?.index === index ? "ring-2 ring-blue-400 ring-inset" : ""
                }`}
                style={{ width: `${stop.ratio}%`, backgroundColor: colorFlash[stop.id] || stop.color, cursor: altHover ? EMPTY_DROPPER : dropperCursor || undefined }}
                onMouseEnter={() => { hoveredStopRef.current = { bandId: band.id, stopId: stop.id }; }}
                onMouseLeave={() => { if (hoveredStopRef.current?.stopId === stop.id) hoveredStopRef.current = null; }}
                onClick={async (e) => {
                  if (e.altKey) {
                    e.stopPropagation();
                    e.preventDefault();
                    if (eyedropperBusy.current) return;
                    if ("EyeDropper" in window) {
                      eyedropperBusy.current = true;
                      try {
                        const dropper = new (window as any).EyeDropper();
                        const result = await dropper.open();
                        const color = (result.sRGBHex as string).toUpperCase();
                        setColorFlash((prev) => ({ ...prev, [stop.id]: color }));
                        onChange(
                          bands.map((item) =>
                            item.id === band.id
                              ? { ...item, stops: item.stops.map((s) => s.id === stop.id ? { ...s, color } : s) }
                              : item,
                          ),
                        );
                        setPickedColor(color);
                      } catch { /* user cancelled eyedropper */ }
                      eyedropperBusy.current = false;
                    } else {
                      setPickedColor(stop.color);
                    }
                    return;
                  }
                  if (pickedColor) {
                    e.stopPropagation();
                    setColorFlash((prev) => ({ ...prev, [stop.id]: pickedColor }));
                    onChange(
                      bands.map((item) =>
                        item.id === band.id
                          ? { ...item, stops: item.stops.map((s) => s.id === stop.id ? { ...s, color: pickedColor } : s) }
                          : item,
                      ),
                    );
                    setPickedColor(null);
                    return;
                  }
                  setSelectedStop((prev) =>
                    prev?.bandId === band.id && prev?.stopId === stop.id
                      ? null
                      : { bandId: band.id, stopId: stop.id },
                  );
                }}
              >
                <span className="pointer-events-none rounded-full bg-white/80 px-2 py-1 text-[11px] font-medium text-slate-700 shadow-sm">
                  {stop.ratio}%
                </span>
                <button
                  type="button"
                  aria-label="删除颜色"
                  disabled={band.stops.length <= 1}
                  onClick={(event) => {
                    event.stopPropagation();
                    onChange(
                      bands.map((item) =>
                        item.id === band.id
                          ? { ...item, stops: removeStop(item.stops, index) }
                          : item,
                      ),
                    );
                    if (selectedStop?.stopId === stop.id) {
                      setSelectedStop(null);
                    }
                  }}
                  className="absolute right-2 top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-red-500 text-[10px] text-white opacity-0 shadow transition group-hover:opacity-100 disabled:hidden"
                >
                  -
                </button>
                {index < band.stops.length - 1 && (
                  <button
                    type="button"
                    aria-label="拖动调整比例"
                    onPointerDown={(event) => {
                      event.stopPropagation();
                      if (altHover) return;
                      const bar = barRefs.current[band.id];
                      if (!bar) return;
                      dragState.current = {
                        bandId: band.id,
                        dividerIndex: index,
                        startX: event.clientX,
                        barWidth: bar.getBoundingClientRect().width,
                        leftRatio: band.stops[index].ratio,
                        rightRatio: band.stops[index + 1].ratio,
                      };
                      setActiveDivider(`${band.id}-${index}`);
                      document.body.style.cursor = "ew-resize";
                      document.body.style.userSelect = "none";
                    }}
                    className={`absolute right-0 top-1/2 z-10 h-full w-3 -translate-y-1/2 translate-x-1/2 cursor-ew-resize ${
                      activeDivider === `${band.id}-${index}` ? "opacity-100" : "opacity-80"
                    }`}
                  >
                    <span className="absolute left-1/2 top-1/2 h-6 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow" />
                  </button>
                )}
              </div>
            ))}
          </div>

          {currentSelection?.band.id === band.id && (
            <div className="mt-4 rounded-[24px] border border-slate-200 bg-slate-50/80 p-5 shadow-sm">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-slate-700">颜色编辑</p>
                  <p className="mt-1 text-xs leading-5 text-slate-500">
                    点击色块后可直接在这里修改颜色，色值统一使用 Hex 格式。
                  </p>
                </div>
                <div className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-500 shadow-sm">
                  {currentSelection.stop.ratio}%
                </div>
              </div>

              <div className="mt-5 space-y-4">
                <div className="w-[260px] overflow-hidden rounded-[20px] border border-slate-200 bg-white p-3 shadow-sm">
                  <HexColorPicker
                    color={currentSelection.stop.color}
                    onChange={(nextColor) =>
                      onChange(
                        bands.map((item) =>
                          item.id === band.id
                            ? {
                                ...item,
                                stops: item.stops.map((stop) =>
                                  stop.id === currentSelection.stop.id
                                    ? { ...stop, color: nextColor.toUpperCase() }
                                    : stop,
                                ),
                              }
                            : item,
                        ),
                      )
                    }
                  />
                </div>

                <div className="max-w-[260px] space-y-2">
                  <label className="block text-xs font-medium tracking-wide text-slate-500">HEX 色值</label>
                  <input
                    value={hexDraft}
                    onChange={(event) => {
                      const next = event.target.value.toUpperCase();
                      setHexDraft(next);
                      if (!isValidHex(next)) return;
                      const normalized = normalizeHex(next);
                      onChange(
                        bands.map((item) =>
                          item.id === band.id
                            ? {
                                ...item,
                                stops: item.stops.map((stop) =>
                                  stop.id === currentSelection.stop.id ? { ...stop, color: normalized } : stop,
                                ),
                              }
                            : item,
                        ),
                      );
                    }}
                    onBlur={() => {
                      if (!isValidHex(hexDraft)) {
                        setHexDraft(currentSelection.stop.color.toUpperCase());
                      } else {
                        setHexDraft(normalizeHex(hexDraft));
                      }
                    }}
                    placeholder="#8EC421"
                    className={`w-full rounded-2xl border px-4 py-3 text-sm font-medium tracking-wide shadow-sm ${
                      hexDraft && !isValidHex(hexDraft)
                        ? "border-red-300 bg-red-50 text-red-600"
                        : "border-slate-200 bg-white text-slate-700"
                    }`}
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
