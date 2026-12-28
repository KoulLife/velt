import { logError } from "@/server/log";

export function logAuthError(message: string, error?: unknown): void {
  logError("auth", message, error);
}
