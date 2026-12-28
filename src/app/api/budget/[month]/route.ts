import { handleSaveBudget } from "@/server/budget/handler";

export async function PUT(request: Request, { params }: RouteContext<"/api/budget/[month]">) {
  return handleSaveBudget(request, (await params).month);
}
