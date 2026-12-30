import { handleDeleteRecord, handleSaveRecord } from "@/server/asset/handler";

type Context = RouteContext<"/api/assets/[id]/records/[date]">;

export async function PUT(request: Request, { params }: Context) {
  const { id, date } = await params;
  return handleSaveRecord(request, id, date);
}

export async function DELETE(request: Request, { params }: Context) {
  const { id, date } = await params;
  return handleDeleteRecord(request, id, date);
}
