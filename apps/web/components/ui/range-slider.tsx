"use client";

/** Dual-thumb range slider (Part: Job Search filter overhaul, 2026-12-02,
 *  explicit user request — "jahan price hai wahan slider ka option hona
 *  chaiye"). Two overlapping native `<input type="range">` elements, the
 *  standard dependency-free way to build this — each one only ever moves
 *  its own thumb (pointer-events are split via CSS so a click always hits
 *  whichever thumb is physically closest), with a colored track segment
 *  between them drawn underneath for the visual "selected range" look. */
export function RangeSlider({
  min,
  max,
  valueMin,
  valueMax,
  onChange,
  step = 1,
  formatValue = (v: number) => `$${v.toLocaleString()}`,
}: {
  min: number;
  max: number;
  valueMin: number;
  valueMax: number;
  onChange: (next: { min: number; max: number }) => void;
  step?: number;
  formatValue?: (v: number) => string;
}) {
  const safeMax = max > min ? max : min + 1;
  const pct = (v: number) => ((v - min) / (safeMax - min)) * 100;

  function setMin(v: number) {
    onChange({ min: Math.min(v, valueMax), max: valueMax });
  }
  function setMax(v: number) {
    onChange({ min: valueMin, max: Math.max(v, valueMin) });
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="relative h-5">
        <div className="absolute top-1/2 h-1 w-full -translate-y-1/2 rounded-full bg-ink/10" />
        <div
          className="absolute top-1/2 h-1 -translate-y-1/2 rounded-full bg-accent"
          style={{ left: `${pct(valueMin)}%`, right: `${100 - pct(valueMax)}%` }}
        />
        <input
          type="range"
          min={min}
          max={safeMax}
          step={step}
          value={valueMin}
          onChange={(e) => setMin(Number(e.target.value))}
          className="pointer-events-none absolute inset-0 h-5 w-full appearance-none bg-transparent
            [&::-webkit-slider-runnable-track]:appearance-none [&::-webkit-slider-runnable-track]:bg-transparent
            [&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:w-3.5
            [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-accent
            [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:shadow
            [&::-webkit-slider-thumb]:cursor-pointer
            [&::-moz-range-thumb]:pointer-events-auto [&::-moz-range-thumb]:h-3.5 [&::-moz-range-thumb]:w-3.5
            [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-accent [&::-moz-range-thumb]:border-2
            [&::-moz-range-thumb]:border-white [&::-moz-range-thumb]:shadow [&::-moz-range-thumb]:cursor-pointer"
          aria-label="Minimum price"
        />
        <input
          type="range"
          min={min}
          max={safeMax}
          step={step}
          value={valueMax}
          onChange={(e) => setMax(Number(e.target.value))}
          className="pointer-events-none absolute inset-0 h-5 w-full appearance-none bg-transparent
            [&::-webkit-slider-runnable-track]:appearance-none [&::-webkit-slider-runnable-track]:bg-transparent
            [&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:w-3.5
            [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-accent
            [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:shadow
            [&::-webkit-slider-thumb]:cursor-pointer
            [&::-moz-range-thumb]:pointer-events-auto [&::-moz-range-thumb]:h-3.5 [&::-moz-range-thumb]:w-3.5
            [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-accent [&::-moz-range-thumb]:border-2
            [&::-moz-range-thumb]:border-white [&::-moz-range-thumb]:shadow [&::-moz-range-thumb]:cursor-pointer"
          aria-label="Maximum price"
        />
      </div>
      <div className="flex items-center justify-between text-xs text-ink/60">
        <span>{formatValue(valueMin)}</span>
        <span>{formatValue(valueMax)}</span>
      </div>
    </div>
  );
}
