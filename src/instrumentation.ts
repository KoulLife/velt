/** 서버가 켜질 때 접속 정보가 빠져 있으면 바로 이유를 알립니다. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { readDatabaseConfig } = await import("@/server/db/config");
    readDatabaseConfig(process.env);
  }
}
