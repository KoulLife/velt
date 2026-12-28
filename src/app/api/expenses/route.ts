import { handleCreateExpense } from "@/server/expense/handler";

export async function POST(request: Request) {
  return handleCreateExpense(request);
}
