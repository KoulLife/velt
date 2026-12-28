import { readAuthConfig } from "@/server/auth/config";
import { readDatabaseConfig } from "./config";
import { migrateDatabase } from "./migrate";

export async function prepareServer(): Promise<void> {
  try {
    const database = readDatabaseConfig(process.env);
    readAuthConfig(process.env);
    // 개발 중에는 작업 중인 표 변경이 저절로 적용되지 않도록 `npm run db:migrate`로 직접 적용합니다.
    if (process.env.NODE_ENV === "production") await migrateDatabase(database);
  } catch (error) {
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
    console.error(`Velt를 켤 수 없습니다. ${cause instanceof Error ? cause.message || cause.name : cause}`);
    process.exit(1);
  }
}
