import type { Metadata } from "next";
import { requireUser } from "@/app/_auth/session";
import { loadExpenses } from "@/app/_expense/data";
import { AppShell } from "@/app/_components/AppShell";
import { ExpensesClient } from "./ExpensesClient";

export const metadata: Metadata = {
  title: "지출 · Velt",
};

export default async function ExpensesPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string | string[]; category?: string | string[] }>;
}) {
  await requireUser();
  const params = await searchParams;
  const month = typeof params.month === "string" ? params.month : undefined;
  const category = typeof params.category === "string" ? params.category : undefined;
  const data = await loadExpenses(month, category);

  return (
    <AppShell activePath="/expenses">
      <ExpensesClient data={data} />
    </AppShell>
  );
}
