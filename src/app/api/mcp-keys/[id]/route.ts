import { handleDeleteMcpKey } from "@/server/mcp/keys-handler";

export async function DELETE(request: Request, { params }: RouteContext<"/api/mcp-keys/[id]">) {
  return handleDeleteMcpKey(request, (await params).id);
}
