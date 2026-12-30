import { handleCheckImport } from "@/server/expense/handler";

export async function POST(request: Request) {
  return handleCheckImport(request);
}
