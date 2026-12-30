import type { Database } from "@/server/db/client";
import type { McpUser } from "./keys";

export type ToolContext = { database: Database; user: McpUser; now: Date };

/** `text`는 `structuredContent`를 읽지 않는 AI 앱도 답할 수 있을 만큼 담습니다. */
export type ToolOutput = { text: string; data: Record<string, unknown> };

/** AI에게 그대로 보여주는 오류. 다음에 할 일을 적고, 내부 오류 내용은 담지 않습니다. */
export class ToolError extends Error {}

export const won = (amount: number) => `${amount.toLocaleString("ko-KR")}원`;

export const signedWon = (amount: number) => (amount > 0 ? `+${won(amount)}` : won(amount));

/** 사용자가 적은 글자는 따옴표로 감싸 안내문과 구분합니다. */
export const quote = (text: string) => JSON.stringify(text);

export const quoteAll = (names: string[]) => names.map(quote).join(", ");
