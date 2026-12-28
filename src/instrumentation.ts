/** 서버가 켜질 때 설정을 확인하고 표 변경을 적용합니다. 문제가 있으면 이유를 남기고 종료합니다. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { prepareServer } = await import("@/server/db/prepare");
    await prepareServer();
  }
}
