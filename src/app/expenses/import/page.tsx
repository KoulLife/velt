import type { Metadata } from "next";
import { requireUser } from "@/app/_auth/session";
import { loadExpenses } from "@/app/_expense/data";
import { AppShell } from "@/app/_components/AppShell";
import { CsvImportClient } from "./CsvImportClient";

export const metadata: Metadata = {
  title: "CSV 올리기 · Velt",
};

export default async function CsvImportPage() {
  await requireUser();
  const data = await loadExpenses();

  return (
    <AppShell activePath="/expenses">
      <CsvImportClient today={data.today} categoryOptions={data.categoryOptions} />
    </AppShell>
  );
}
