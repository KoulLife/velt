import { handleMcp } from "@/server/mcp/handler";

/** `GET`과 `DELETE`는 만들지 않아 Next.js가 405로 답합니다. */
export async function POST(request: Request) {
  return handleMcp(request);
}
