import { handleAuthRequest } from "@/server/auth/handler";

export async function POST(request: Request, { params }: RouteContext<"/api/auth/[...all]">) {
  return handleAuthRequest(request, (await params).all.join("/"));
}
