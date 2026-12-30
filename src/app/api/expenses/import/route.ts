import { handleImportExpenses } from "@/server/expense/handler";

export async function POST(request: Request) {
  return handleImportExpenses(request);
}
