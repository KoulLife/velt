export type DatabaseConfig = {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
};

const REQUIRED = [
  "POSTGRES_HOST",
  "POSTGRES_PORT",
  "POSTGRES_USER",
  "POSTGRES_PASSWORD",
  "POSTGRES_DB",
] as const;

/** 오류에는 변수 이름만 담고 값은 담지 않습니다. */
export function readDatabaseConfig(
  env: Record<string, string | undefined>,
): DatabaseConfig {
  const missing = REQUIRED.filter((name) => !env[name]?.trim());
  if (missing.length > 0) {
    throw new Error(
      `필요한 환경 변수가 없습니다: ${missing.join(", ")}. .env.example을 .env로 복사하고 값을 채워 주세요.`,
    );
  }

  const port = Number(env.POSTGRES_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("POSTGRES_PORT는 1부터 65535 사이의 정수여야 합니다.");
  }

  return {
    host: env.POSTGRES_HOST!,
    port,
    user: env.POSTGRES_USER!,
    password: env.POSTGRES_PASSWORD!,
    database: env.POSTGRES_DB!,
  };
}
