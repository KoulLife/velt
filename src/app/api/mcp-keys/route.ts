import { handleCreateMcpKey } from "@/server/mcp/keys-handler";

export async function POST(request: Request) {
  return handleCreateMcpKey(request);
}
