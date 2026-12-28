import { handleDeleteExpense, handleUpdateExpense } from "@/server/expense/handler";

export async function PUT(request: Request, { params }: RouteContext<"/api/expenses/[id]">) {
  return handleUpdateExpense(request, (await params).id);
}

export async function DELETE(request: Request, { params }: RouteContext<"/api/expenses/[id]">) {
  return handleDeleteExpense(request, (await params).id);
}
