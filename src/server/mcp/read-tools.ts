import { loadAssetsView } from "@/server/asset/view";
import { loadBudgetView } from "@/server/budget/store";
import { loadExpensesView, loadHomeView } from "@/server/expense/view";
import type { AssetType, CompareUnit } from "@/shared/asset";
import { normalizeName, summarize } from "@/shared/budget-calc";
import type { ExpensesView, HomeView, MonthInfo } from "@/shared/expense";
import { quote, quoteAll, signedWon, ToolError, won, type ToolContext, type ToolOutput } from "./tool";

const PAGE_SIZE = 100;

const BUDGET_NOTE = {
  saved: "",
  copied: " (이 달 예산을 아직 저장하지 않아 저장한 다른 달의 예산으로 계산)",
  default: "",
};

export const TYPE_NAMES: Record<AssetType, string> = {
  cash: "현금·입출금",
  saving: "예금·적금",
  invest: "주식·펀드",
  other: "기타 자산",
  debt: "빚",
};

export async function getMonthStatus(
  context: ToolContext,
  { month }: { month?: string },
): Promise<ToolOutput> {
  const { database, user, now } = context;
  const past = month === undefined ? null : await loadMonth(context, month);
  if (past && past.month !== past.currentMonth) {
    const budget = await loadBudgetView(database, user.id, past.month, now);
    return monthStatus(past, summarize(budget).unallocated, null);
  }
  const home = await loadHomeView(database, user.id, now);
  return monthStatus(home, home.unallocated, home);
}

function monthStatus(
  view: MonthInfo & Pick<HomeView, "usage">,
  unallocated: number,
  home: HomeView | null,
): ToolOutput {
  const { month, period, today, usage, budgetSource } = view;
  // 예산을 만든 적이 없으면 화면처럼 쓴 돈만 보여줍니다.
  const hasBudget = budgetSource !== "default";
  const categories = usage.categories.map(({ name, budget, spent, remaining }) => ({
    name,
    budget: hasBudget ? budget : null,
    spent,
    remaining: hasBudget && budget !== null ? remaining : null,
  }));
  const previous = home?.trend.previous ?? null;
  const comparison = previous && {
    previousMonth: previous.month,
    previousPeriod: previous.period,
    currentSpent: usage.spentTotal,
    previousSpentAtSamePoint: previous.samePoint,
    difference: previous.difference,
    categories: previous.categories.map(({ name, current, previous: before, difference }) => ({
      name,
      current,
      previous: before,
      difference,
    })),
  };
  const data = {
    month,
    period,
    today,
    isCurrentMonth: home !== null,
    hasBudget,
    budgetSource,
    spentTotal: usage.spentTotal,
    budgetTotal: hasBudget ? usage.budgetTotal : null,
    remaining: hasBudget ? usage.remaining : null,
    unallocated: hasBudget ? unallocated : null,
    daysLeft: home?.daysLeft ?? null,
    dailyAvailable: hasBudget ? (home?.dailyAvailable ?? null) : null,
    categories,
    comparison,
  };

  const lines = [`${describeMonth(view)}${BUDGET_NOTE[budgetSource]}`];
  if (hasBudget) {
    lines.push(
      `더 쓸 수 있는 돈 ${won(usage.remaining)} (예산 ${won(usage.budgetTotal)}, 쓴 돈 ${won(usage.spentTotal)})`,
      `아직 배정하지 않은 돈 ${won(unallocated)}`,
    );
  } else {
    lines.push(`쓴 돈 ${won(usage.spentTotal)}. 예산을 아직 만들지 않아 더 쓸 수 있는 돈은 알 수 없음`);
  }
  if (home) {
    const daily = data.dailyAvailable === null ? "" : `, 하루에 쓸 수 있는 돈 ${won(data.dailyAvailable)}`;
    lines.push(`오늘을 포함해 ${home.daysLeft}일 남음${daily}`);
  }
  lines.push("항목별:");
  for (const { name, budget, spent, remaining } of categories) {
    const rest = remaining === null ? "예산 없음" : `예산 ${won(budget!)}, 남은 돈 ${won(remaining)}`;
    lines.push(`- ${quote(name)}: 쓴 돈 ${won(spent)}, ${rest}`);
  }
  if (previous) {
    lines.push(
      `지난달 같은 시점까지 쓴 돈 ${won(previous.samePoint)}, 이번 달과의 차이 ${signedWon(previous.difference)}`,
    );
  } else if (home) {
    lines.push("지난달 지출 기록이 없어 비교할 수 없음");
  }
  return { text: lines.join("\n"), data };
}

type ListInput = { month?: string; category?: string; query?: string; page?: number };

export async function listExpenses(
  context: ToolContext,
  { month, category, query, page = 1 }: ListInput,
): Promise<ToolOutput> {
  const view = await loadMonth(context, month);
  const categoryName = category === undefined ? null : normalizeName(category);
  const names = view.usage.categories.map(({ name }) => name);
  if (categoryName !== null && !names.includes(categoryName)) {
    throw new ToolError(
      `${view.month}에 ${quote(categoryName)} 항목이 없습니다. 다음 중에서 골라 다시 부르세요: ${quoteAll(names)}`,
    );
  }

  const search = query === undefined ? "" : normalizeName(query).toLowerCase();
  const found = view.expenses.filter(
    (item) =>
      (categoryName === null || item.category.name === categoryName) &&
      item.memo.toLowerCase().includes(search),
  );
  const amount = found.reduce((sum, item) => sum + item.amount, 0);
  const pageCount = Math.max(1, Math.ceil(found.length / PAGE_SIZE));
  if (page > pageCount) {
    throw new ToolError(`${page}쪽은 없습니다. 1쪽부터 ${pageCount}쪽까지 부를 수 있습니다.`);
  }
  const expenses = found.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((item) => ({
    date: item.date,
    amount: item.amount,
    category: item.category.name,
    memo: item.memo,
  }));

  const { period, today } = view;
  const lines = [
    describeMonth(view),
    `조건에 맞는 지출 ${found.length}건, 합계 ${won(amount)} (${pageCount}쪽 중 ${page}쪽)`,
    ...expenses.map(
      (item) =>
        `- ${item.date} ${won(item.amount)} ${quote(item.category)}${item.memo && ` ${quote(item.memo)}`}`,
    ),
  ];
  return {
    text: lines.join("\n"),
    data: { month: view.month, period, today, count: found.length, amount, page, pageCount, expenses },
  };
}

export async function getNetWorth(
  { database, user, now }: ToolContext,
  { unit }: { unit?: CompareUnit },
): Promise<ToolOutput> {
  const view = await loadAssetsView(database, user.id, unit, now);
  const { today, netWorth, assetTotal, debtTotal, change, points } = view;
  const assets = view.assets.map(({ name, type, records, daysSinceUpdate }) => {
    const { date, value, principal } = records[0]!;
    return { name, type, value, principal, recordedOn: date, daysSinceUpdate };
  });
  const data = { today, unit: view.unit, netWorth, assetTotal, debtTotal, change, points, assets };
  if (netWorth === null) return { text: "적어 둔 자산이 없습니다.", data };

  const lines = [`${today} 기준 순자산 ${won(netWorth)} (자산 ${won(assetTotal)}, 빚 ${won(debtTotal)})`];
  if (change) {
    lines.push(
      `${change.since}보다 ${signedWon(change.total)}: 넣은 돈 ${signedWon(change.contributed)}, 불어난 돈 ${signedWon(change.grown)}, 새로 적은 자산 ${signedWon(change.added)}, 그 밖의 변화 ${signedWon(change.rest)}`,
    );
  } else {
    lines.push("비교할 지난 기록이 없음");
  }
  const known = points.filter(({ value }) => value !== null);
  lines.push(`추이: ${known.map(({ date, value }) => `${date} ${won(value!)}`).join(", ")}`, "자산:");
  for (const { name, type, value, principal, recordedOn } of assets) {
    const paid = principal === null ? "" : `, 원금 ${won(principal)}`;
    lines.push(`- ${quote(name)} (${TYPE_NAMES[type]}): ${won(value)}${paid}, ${recordedOn} 기록`);
  }
  return { text: lines.join("\n"), data };
}

/** 화면은 잘못된 달을 이번 달로 바꿔 보여주지만, AI에게는 다른 달의 숫자를 주지 않고 오류를 냅니다. */
async function loadMonth(
  { database, user, now }: ToolContext,
  month: string | undefined,
): Promise<ExpensesView> {
  const view = await loadExpensesView(database, user.id, { month }, now);
  if (month !== undefined && view.month !== month) {
    throw new ToolError(
      `${month}은 볼 수 없습니다. 2000-01부터 이번 달(${view.currentMonth})까지 볼 수 있습니다. 이번 달은 month를 빼고 부르세요.`,
    );
  }
  return view;
}

const describeMonth = ({ month, period, today }: MonthInfo) =>
  `${month} 예산 기간 ${period.start} ~ ${period.end}, 오늘 ${today}`;
