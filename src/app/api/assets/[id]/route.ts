import { handleDeleteAsset, handleRenameAsset } from "@/server/asset/handler";

export async function PUT(request: Request, { params }: RouteContext<"/api/assets/[id]">) {
  return handleRenameAsset(request, (await params).id);
}

export async function DELETE(request: Request, { params }: RouteContext<"/api/assets/[id]">) {
  return handleDeleteAsset(request, (await params).id);
}
