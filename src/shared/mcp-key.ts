export const MAX_MCP_KEYS = 10;
export const MAX_MCP_KEY_NAME_LENGTH = 30;

/** `read`는 보기만, `write`는 보기와 적기 */
export const MCP_PERMISSIONS = ["read", "write"] as const;
export type McpPermission = (typeof MCP_PERMISSIONS)[number];

/** 화면에 보여주는 연결. 키 값은 담지 않습니다. */
export type McpKey = {
  id: string;
  name: string;
  permission: McpPermission;
  /** 한국 시간의 `YYYY-MM-DD` */
  createdOn: string;
  expiresOn: string;
  lastUsedOn: string | null;
  expired: boolean;
};

export type McpKeyInput = { name: string; permission: McpPermission };

export type McpKeyErrorCode = "invalid_input" | "too_many" | "not_found" | "unauthorized" | "unavailable";

export type McpKeyFailure = { ok: false; code: McpKeyErrorCode };

/** `secret`은 이때 한 번만 돌려줍니다. */
export type CreateMcpKeyResult = { ok: true; key: McpKey; secret: string } | McpKeyFailure;

export type DeleteMcpKeyResult = { ok: true } | McpKeyFailure;
