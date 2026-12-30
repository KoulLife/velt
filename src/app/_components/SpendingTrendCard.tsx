"use client";

import Link from "next/link";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { formatWon } from "@/app/_components/budgetMessages";
import type { BudgetMonth } from "@/shared/budget";
import type { SpendingTrend } from "@/shared/expense";
import styles from "./SpendingTrendCard.module.css";

export interface SpendingTrendCardProps {
  trend: SpendingTrend;
  period: { start: string; end: string };
  previousMonth: BudgetMonth;
  className?: string;
}

const SVG_HEIGHT = 200;
const PLOT_TOP = 16;
const PLOT_BOTTOM = 168;
const PLOT_RIGHT_PAD = 12;
const PLOT_H = PLOT_BOTTOM - PLOT_TOP;

function parseIsoUtc(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y ?? 2000, (m ?? 1) - 1, d ?? 1));
}

function addDaysIso(startIso: string, offsetDays: number): string {
  const dt = parseIsoUtc(startIso);
  dt.setUTCDate(dt.getUTCDate() + offsetDays);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function diffDaysInclusive(startIso: string, endIso: string): number {
  const ms = parseIsoUtc(endIso).getTime() - parseIsoUtc(startIso).getTime();
  return Math.max(1, Math.round(ms / 86_400_000) + 1);
}

function formatMonthDay(iso: string): string {
  const parts = iso.split("-");
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  if (!m || !d) return iso;
  return `${m}.${d}`;
}

function formatKoreanMonthDay(iso: string): string {
  const parts = iso.split("-");
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  if (!m || !d) return iso;
  return `${m}월 ${d}일`;
}

function computeNiceAxis(maxVal: number): { yMax: number; ticks: number[]; step: number } {
  if (maxVal <= 0) {
    return { yMax: 30_000, ticks: [0, 10_000, 20_000, 30_000], step: 10_000 };
  }
  const rawStep = maxVal / 3;
  const mag = 10 ** Math.floor(Math.log10(rawStep));
  const norm = rawStep / mag;
  let mult = 10;
  if (norm <= 1) mult = 1;
  else if (norm <= 2) mult = 2;
  else if (norm <= 2.5 && mag >= 10) mult = 2.5;
  else if (norm <= 5) mult = 5;

  const step = Math.max(1, Math.round(mult * mag));
  return {
    yMax: step * 3,
    ticks: [0, step, step * 2, step * 3],
    step,
  };
}

function formatAxisTick(value: number, yMax: number): string {
  if (value === 0) return "0";
  if (yMax >= 1_000_000_000_000) {
    const jo = value / 1_000_000_000_000;
    return `${jo.toLocaleString("ko-KR", { maximumFractionDigits: 1 })}조`;
  }
  if (yMax >= 100_000_000) {
    const eok = value / 100_000_000;
    return `${eok.toLocaleString("ko-KR", { maximumFractionDigits: 1 })}억`;
  }
  if (yMax >= 10_000) {
    const man = value / 10_000;
    return `${man.toLocaleString("ko-KR", { maximumFractionDigits: 1 })}만`;
  }
  return `${value.toLocaleString("ko-KR")}원`;
}

function pickDateTickIndices(chartDays: number, maxLabels: number): number[] {
  if (chartDays <= 1) return [0];
  if (chartDays <= maxLabels) {
    return Array.from({ length: chartDays }, (_, i) => i);
  }
  const result: number[] = [];
  for (let k = 0; k < maxLabels; k++) {
    const idx = Math.round((k * (chartDays - 1)) / (maxLabels - 1));
    if (result[result.length - 1] !== idx) result.push(idx);
  }
  return result;
}

export function SpendingTrendCard({
  trend,
  period,
  previousMonth,
  className,
}: SpendingTrendCardProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [chartWidth, setChartWidth] = useState<number>(320);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => {
      const w = Math.floor(el.getBoundingClientRect().width);
      if (w > 0) setChartWidth(w);
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const currentSpent = trend.current[trend.current.length - 1] ?? 0;
  const hasCurrent = currentSpent > 0;
  const prev = trend.previous;
  const hasAnyData = hasCurrent || prev !== null;

  // 가로축은 이번 달 첫날~마지막 날로 고정
  const currentPeriodDays = useMemo(
    () => diffDaysInclusive(period.start, period.end),
    [period.start, period.end],
  );
  const chartDays = Math.max(currentPeriodDays, trend.current.length, 1);
  const plottedPrev = useMemo(
    () => (prev ? prev.cumulative.slice(0, chartDays) : []),
    [prev, chartDays],
  );

  const tableRowsCount = Math.max(chartDays, prev ? prev.cumulative.length : 0);
  const todayIndex = Math.max(0, Math.min(trend.current.length - 1, chartDays - 1));
  const maxSelectableIndex = Math.max(todayIndex, plottedPrev.length - 1, 0);

  const [selectedIndex, setSelectedIndex] = useState<number>(todayIndex);
  const activeIndex = Math.min(Math.max(0, selectedIndex), maxSelectableIndex);

  // 세로축 최댓값은 실제로 그려지는 값 기준
  let maxVal = 0;
  for (const v of trend.current) if (v > maxVal) maxVal = v;
  for (const v of plottedPrev) if (v > maxVal) maxVal = v;
  const axis = computeNiceAxis(maxVal);
  const tickLabels = axis.ticks.map((t) => formatAxisTick(t, axis.yMax));
  const maxTickChars = Math.max(...tickLabels.map((l) => l.length), 2);
  const plotLeft = Math.min(82, Math.max(42, maxTickChars * 8 + 14));
  const plotRight = Math.max(plotLeft + 40, chartWidth - PLOT_RIGHT_PAD);
  const plotW = plotRight - plotLeft;

  const xAt = (idx: number): number => {
    if (chartDays <= 1) return plotLeft;
    return plotLeft + (idx / (chartDays - 1)) * plotW;
  };

  const yAt = (val: number): number => {
    return PLOT_BOTTOM - (val / axis.yMax) * PLOT_H;
  };

  const currentPoints = trend.current
    .map((v, i) => `${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`)
    .join(" ");

  const prevPoints = plottedPrev
    .map((v, i) => `${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`)
    .join(" ");

  const maxXLabels = chartWidth < 340 ? 4 : 5;
  const xTickIndices = useMemo(
    () => pickDateTickIndices(chartDays, maxXLabels),
    [chartDays, maxXLabels],
  );

  function updateFromPointer(event: PointerEvent<SVGSVGElement>) {
    const svg = svgRef.current;
    if (!svg || chartDays <= 1) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) return;
    const localX = event.clientX - rect.left;
    const clamped = Math.min(plotRight, Math.max(plotLeft, localX));
    const ratio = (clamped - plotLeft) / plotW;
    const nearest = Math.round(ratio * (chartDays - 1));
    setSelectedIndex(Math.min(nearest, maxSelectableIndex));
  }

  function handlePointerLeave(event: PointerEvent<SVGSVGElement>) {
    if (event.pointerType === "mouse") {
      setSelectedIndex(todayIndex);
    }
  }

  function handleKeyDown(event: KeyboardEvent<SVGSVGElement>) {
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
      event.preventDefault();
      setSelectedIndex((idx) => Math.max(0, idx - 1));
    } else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
      event.preventDefault();
      setSelectedIndex((idx) => Math.min(maxSelectableIndex, idx + 1));
    } else if (event.key === "Home") {
      event.preventDefault();
      setSelectedIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setSelectedIndex(maxSelectableIndex);
    }
  }

  const selectedCurDate = addDaysIso(period.start, activeIndex);
  const selectedCurVal = activeIndex < trend.current.length ? trend.current[activeIndex] : undefined;
  const selectedPrevDate =
    prev && activeIndex < plottedPrev.length ? addDaysIso(prev.period.start, activeIndex) : null;
  const selectedPrevVal =
    prev && activeIndex < plottedPrev.length ? plottedPrev[activeIndex] : undefined;

  const sliderValueText = useMemo(() => {
    const parts: string[] = [];
    if (selectedCurVal !== undefined) {
      parts.push(`이번 달 ${formatKoreanMonthDay(selectedCurDate)} ${formatWon(selectedCurVal)}`);
    }
    if (selectedPrevVal !== undefined && selectedPrevDate) {
      parts.push(`지난달 ${formatKoreanMonthDay(selectedPrevDate)} ${formatWon(selectedPrevVal)}`);
    }
    return parts.join(", ");
  }, [selectedCurDate, selectedCurVal, selectedPrevDate, selectedPrevVal]);

  const comparisonHeadline = useMemo(() => {
    if (!prev) return null;
    if (prev.difference > 0) {
      return `지난달 이맘때보다 ${formatWon(prev.difference)} 더 썼어요`;
    }
    if (prev.difference < 0) {
      return `지난달 이맘때보다 ${formatWon(Math.abs(prev.difference))} 덜 썼어요`;
    }
    return "지난달 이맘때와 똑같이 썼어요";
  }, [prev]);

  return (
    <section
      className={`${styles.card} ${className ?? ""}`}
      aria-labelledby="home-trend-title"
    >
      <div className={styles.header}>
        <h2 id="home-trend-title" className={styles.title}>
          쓴 돈의 흐름
        </h2>
      </div>

      {!hasAnyData ? (
        <div className={styles.noticeRow}>
          <span>아직 기록한 지출이 없어요. 지출을 적으면 흐름을 보여드려요.</span>
          <Link href={`/expenses?month=${previousMonth}`} className={styles.noticeLink}>
            지난달 내역 보기
          </Link>
        </div>
      ) : (
        <>
          {prev && comparisonHeadline && (
            <div className={styles.headlineWrap}>
              <p className={styles.headline}>{comparisonHeadline}</p>
              <p className={styles.subline}>
                이번 달 {formatWon(currentSpent)} · 지난달 같은 시점 {formatWon(prev.samePoint)}
              </p>
            </div>
          )}

          {/* 두 선의 이름표 항상 표시 */}
          <div className={styles.legend} aria-label="그래프 범례">
            <span className={styles.legendItem}>
              <span className={styles.legendLineSolid} aria-hidden="true" />
              이번 달
            </span>
            {prev && (
              <span className={styles.legendItem}>
                <span className={styles.legendLineDashed} aria-hidden="true" />
                지난달
              </span>
            )}
          </div>

          {/* 선택한 날짜의 금액 설명 (aria-live 미사용 — slider aria-valuetext로 낭독) */}
          <div className={styles.readout}>
            {selectedCurVal !== undefined && (
              <span className={styles.readoutItem}>
                <span className={styles.readoutLabel}>
                  이번 달 ({formatMonthDay(selectedCurDate)})
                </span>
                <span className={styles.readoutVal}>{formatWon(selectedCurVal)}</span>
              </span>
            )}
            {selectedPrevVal !== undefined && selectedPrevDate && (
              <span className={styles.readoutItem}>
                <span className={styles.readoutLabel}>
                  지난달 ({formatMonthDay(selectedPrevDate)})
                </span>
                <span className={styles.readoutVal}>{formatWon(selectedPrevVal)}</span>
              </span>
            )}
          </div>

          {/* 실제 폭에 맞춘 인라인 SVG (1:1 픽셀, 높이 고정, 등장 애니메이션 없음) */}
          <div ref={wrapRef} className={styles.chartWrap} style={{ height: `${SVG_HEIGHT}px` }}>
            <svg
              ref={svgRef}
              className={styles.svg}
              width={chartWidth}
              height={SVG_HEIGHT}
              viewBox={`0 0 ${chartWidth} ${SVG_HEIGHT}`}
              tabIndex={0}
              role="slider"
              aria-label="쓴 돈의 흐름 날짜 선택"
              aria-valuemin={1}
              aria-valuemax={maxSelectableIndex + 1}
              aria-valuenow={activeIndex + 1}
              aria-valuetext={sliderValueText}
              onPointerMove={updateFromPointer}
              onPointerDown={updateFromPointer}
              onPointerLeave={handlePointerLeave}
              onKeyDown={handleKeyDown}
            >
              {/* Y-axis grid lines & labels */}
              {axis.ticks.map((tick, idx) => {
                const y = yAt(tick);
                return (
                  <g key={tick}>
                    <line
                      x1={plotLeft}
                      y1={y}
                      x2={plotRight}
                      y2={y}
                      stroke="var(--chart-grid)"
                      strokeWidth="1"
                    />
                    <text
                      x={plotLeft - 8}
                      y={y + 4}
                      textAnchor="end"
                      className={styles.axisText}
                    >
                      {tickLabels[idx]}
                    </text>
                  </g>
                );
              })}

              {/* X-axis current-month dates only */}
              {xTickIndices.map((idx) => (
                <text
                  key={idx}
                  x={xAt(idx)}
                  y={PLOT_BOTTOM + 22}
                  textAnchor={
                    idx === 0 ? "start" : idx === chartDays - 1 ? "end" : "middle"
                  }
                  className={styles.axisText}
                >
                  {formatMonthDay(addDaysIso(period.start, idx))}
                </text>
              ))}

              {/* Active vertical guide line */}
              <line
                x1={xAt(activeIndex)}
                y1={PLOT_TOP}
                x2={xAt(activeIndex)}
                y2={PLOT_BOTTOM}
                stroke="var(--border-strong)"
                strokeWidth="1"
                strokeDasharray="3 3"
              />

              {/* Previous month dashed line (plotted up to current month length) */}
              {plottedPrev.length >= 2 && (
                <polyline
                  fill="none"
                  stroke="var(--chart-principal)"
                  strokeWidth="2"
                  strokeDasharray="5 4"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={prevPoints}
                />
              )}
              {plottedPrev.length === 1 && (
                <circle
                  cx={xAt(0)}
                  cy={yAt(plottedPrev[0] ?? 0)}
                  r="3.5"
                  fill="var(--chart-principal)"
                />
              )}

              {/* Current month solid line */}
              {trend.current.length >= 2 && (
                <polyline
                  fill="none"
                  stroke="var(--chart-primary)"
                  strokeWidth="2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={currentPoints}
                />
              )}

              {/* Active point on previous month */}
              {selectedPrevVal !== undefined && (
                <circle
                  cx={xAt(activeIndex)}
                  cy={yAt(selectedPrevVal)}
                  r="4"
                  fill="var(--chart-principal)"
                  stroke="var(--bg-surface)"
                  strokeWidth="2"
                />
              )}

              {/* Today dot (always visible, even on day 1) */}
              <circle
                cx={xAt(todayIndex)}
                cy={yAt(currentSpent)}
                r="4.5"
                fill="var(--chart-primary)"
                stroke="var(--bg-surface)"
                strokeWidth="2"
              />

              {/* Active point on current month (if different from today) */}
              {selectedCurVal !== undefined && activeIndex !== todayIndex && (
                <circle
                  cx={xAt(activeIndex)}
                  cy={yAt(selectedCurVal)}
                  r="4.5"
                  fill="var(--chart-primary)"
                  stroke="var(--bg-surface)"
                  strokeWidth="2"
                />
              )}
            </svg>
          </div>

          <p className={styles.kbdHint}>
            방향키, Home, End 키로 날짜별 금액을 확인할 수 있어요.
          </p>

          {!prev && (
            <div className={styles.noticeRow}>
              <span>지난달 지출을 적으면 비교해 드려요.</span>
              <Link href={`/expenses?month=${previousMonth}`} className={styles.noticeLink}>
                지난달 내역 보기
              </Link>
            </div>
          )}

          {/* 항목별로 달라진 점 */}
          {prev && prev.categories.length > 0 && (
            <div className={styles.changesSection}>
              <h3 className={styles.changesTitle}>항목별로 달라진 점</h3>
              <ul className={styles.changesList}>
                {prev.categories.map((cat) => (
                  <li key={cat.id} className={styles.changeRow}>
                    <span className={styles.changeName}>{cat.name}</span>
                    <span className={styles.changeRight}>
                      <span className={styles.changeCurrent}>{formatWon(cat.current)}</span>
                      <span className={styles.changeDiff}>
                        {cat.difference > 0
                          ? `지난달보다 ${formatWon(cat.difference)} 많음`
                          : cat.difference < 0
                            ? `지난달보다 ${formatWon(Math.abs(cat.difference))} 적음`
                            : "지난달과 같음"}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* 표로 보기 (지난달이 더 길어도 전체 일수 포함) */}
          <details className={styles.tableDetails}>
            <summary className={styles.tableSummary}>표로 보기</summary>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">날짜</th>
                    <th scope="col">이번 달</th>
                    {prev && <th scope="col">지난달 날짜</th>}
                    {prev && <th scope="col">지난달</th>}
                  </tr>
                </thead>
                <tbody>
                  {Array.from({ length: tableRowsCount }, (_, idx) => {
                    const curDate =
                      idx < chartDays ? formatMonthDay(addDaysIso(period.start, idx)) : "—";
                    const curVal =
                      idx < trend.current.length ? formatWon(trend.current[idx] ?? 0) : "—";
                    const prevDate =
                      prev && idx < prev.cumulative.length
                        ? formatMonthDay(addDaysIso(prev.period.start, idx))
                        : "—";
                    const prevVal =
                      prev && idx < prev.cumulative.length
                        ? formatWon(prev.cumulative[idx] ?? 0)
                        : "—";

                    return (
                      <tr key={idx}>
                        <td>{curDate}</td>
                        <td>{curVal}</td>
                        {prev && <td>{prevDate}</td>}
                        {prev && <td>{prevVal}</td>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </section>
  );
}
