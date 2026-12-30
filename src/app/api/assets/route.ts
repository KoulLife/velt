import { handleCreateAsset } from "@/server/asset/handler";

export async function POST(request: Request) {
  return handleCreateAsset(request);
}
