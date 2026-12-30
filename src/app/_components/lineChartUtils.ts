import { useEffect, useState, type KeyboardEvent, type RefObject } from "react";

export function useContainerWidth(
  ref: RefObject<HTMLElement | null>,
  fallback = 320,
): number {
  const [width, setWidth] = useState<number>(fallback);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const w = Math.floor(el.getBoundingClientRect().width);
      if (w > 0) setWidth(w);
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);

  return width;
}

export function computeNiceStep(span: number, intervals = 3): number {
  if (span <= 0) return 10_000;
  const rawStep = span / intervals;
  const mag = 10 ** Math.floor(Math.log10(rawStep));
  const norm = rawStep / mag;
  let mult = 10;
  if (norm <= 1) mult = 1;
  else if (norm <= 2) mult = 2;
  else if (norm <= 2.5 && mag >= 10) mult = 2.5;
  else if (norm <= 5) mult = 5;
  return Math.max(1, Math.round(mult * mag));
}

export function computeZeroBasedAxis(maxVal: number): {
  yMin: number;
  yMax: number;
  ticks: number[];
  step: number;
} {
  if (maxVal <= 0) {
    return { yMin: 0, yMax: 30_000, ticks: [0, 10_000, 20_000, 30_000], step: 10_000 };
  }
  const step = computeNiceStep(maxVal, 3);
  return {
    yMin: 0,
    yMax: step * 3,
    ticks: [0, step, step * 2, step * 3],
    step,
  };
}

/**
 * 음수·양수·0을 모두 지원하는 추이 그래프용 세로축 계산.
 * 0을 지나는 경우 0 눈금이 정확히 포함됩니다.
 */
export function computeSignedRangeAxis(
  minVal: number,
  maxVal: number,
): {
  yMin: number;
  yMax: number;
  ticks: number[];
  step: number;
} {
  let lo = minVal;
  let hi = maxVal;

  if (lo === hi) {
    const pad = Math.max(Math.round(Math.abs(lo) * 0.15), 100_000);
    lo -= pad;
    hi += pad;
  }

  const step = computeNiceStep(hi - lo, 3);
  let yMin = Math.floor(lo / step) * step;
  let yMax = Math.ceil(hi / step) * step;
  if (yMin === yMax) yMax = yMin + step;

  const ticks: number[] = [];
  const count = Math.round((yMax - yMin) / step);
  if (count <= 5) {
    for (let i = 0; i <= count; i++) {
      ticks.push(yMin + i * step);
    }
  } else {
    const biggerStep = computeNiceStep(hi - lo, 2);
    yMin = Math.floor(lo / biggerStep) * biggerStep;
    yMax = Math.ceil(hi / biggerStep) * biggerStep;
    const c2 = Math.round((yMax - yMin) / biggerStep);
    for (let i = 0; i <= c2; i++) {
      ticks.push(yMin + i * biggerStep);
    }
    return { yMin, yMax, ticks, step: biggerStep };
  }

  return { yMin, yMax, ticks, step };
}

export function formatAxisTick(value: number, maxAbs: number): string {
  if (value === 0) return "0";
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  if (maxAbs >= 1_000_000_000_000) {
    const jo = abs / 1_000_000_000_000;
    return `${sign}${jo.toLocaleString("ko-KR", { maximumFractionDigits: 1 })}조`;
  }
  if (maxAbs >= 100_000_000) {
    const eok = abs / 100_000_000;
    return `${sign}${eok.toLocaleString("ko-KR", { maximumFractionDigits: 1 })}억`;
  }
  if (maxAbs >= 10_000) {
    const man = abs / 10_000;
    return `${sign}${man.toLocaleString("ko-KR", { maximumFractionDigits: 1 })}만`;
  }
  return `${sign}${abs.toLocaleString("ko-KR")}원`;
}

export function pickTickIndices(totalCount: number, maxLabels: number): number[] {
  if (totalCount <= 1) return [0];
  if (totalCount <= maxLabels) {
    return Array.from({ length: totalCount }, (_, i) => i);
  }
  const result: number[] = [];
  for (let k = 0; k < maxLabels; k++) {
    const idx = Math.round((k * (totalCount - 1)) / (maxLabels - 1));
    if (result[result.length - 1] !== idx) result.push(idx);
  }
  return result;
}

export function handleSliderKeyDown(
  event: KeyboardEvent<SVGSVGElement>,
  minIdx: number,
  maxIdx: number,
  setIndex: (updater: (prev: number) => number) => void,
): void {
  if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
    event.preventDefault();
    setIndex((idx) => Math.max(minIdx, idx - 1));
  } else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
    event.preventDefault();
    setIndex((idx) => Math.min(maxIdx, idx + 1));
  } else if (event.key === "Home") {
    event.preventDefault();
    setIndex(() => minIdx);
  } else if (event.key === "End") {
    event.preventDefault();
    setIndex(() => maxIdx);
  }
}
