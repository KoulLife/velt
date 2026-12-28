import { describe, expect, it } from "vitest";
import { readDatabaseConfig } from "@/server/db/config";

const VALID_ENV = {
  POSTGRES_HOST: "127.0.0.1",
  POSTGRES_PORT: "5432",
  POSTGRES_USER: "velt",
  POSTGRES_PASSWORD: "super-secret-password-9876",
  POSTGRES_DB: "velt",
};

const REQUIRED_KEYS = [
  "POSTGRES_HOST",
  "POSTGRES_PORT",
  "POSTGRES_USER",
  "POSTGRES_PASSWORD",
  "POSTGRES_DB",
] as const;

describe("readDatabaseConfig", () => {
  it("정상 환경 변수를 데이터베이스 설정 객체로 반환한다", () => {
    expect(readDatabaseConfig(VALID_ENV)).toEqual({
      host: "127.0.0.1",
      port: 5432,
      user: "velt",
      password: "super-secret-password-9876",
      database: "velt",
    });
  });

  it.each(REQUIRED_KEYS)("필수 변수 %s가 누락되면 오류를 낸다", (key) => {
    const env: Record<string, string | undefined> = { ...VALID_ENV };
    delete env[key];

    expect(() => readDatabaseConfig(env)).toThrowError(key);
  });

  it("여러 변수가 동시에 누락되면 누락된 변수 이름을 모두 오류에 포함한다", () => {
    const env = {
      POSTGRES_HOST: "127.0.0.1",
      POSTGRES_PASSWORD: "super-secret-password-9876",
    };

    let message = "";
    try {
      readDatabaseConfig(env);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }

    expect(message).toContain("POSTGRES_PORT");
    expect(message).toContain("POSTGRES_USER");
    expect(message).toContain("POSTGRES_DB");
    expect(message).not.toContain(env.POSTGRES_PASSWORD);
  });

  it.each(REQUIRED_KEYS)("필수 변수 %s가 빈 문자열이면 오류를 낸다", (key) => {
    const env = { ...VALID_ENV, [key]: "" };

    expect(() => readDatabaseConfig(env)).toThrowError(key);
  });

  it.each(REQUIRED_KEYS)("필수 변수 %s가 공백만 있으면 오류를 낸다", (key) => {
    const env = { ...VALID_ENV, [key]: "   \t\n " };

    expect(() => readDatabaseConfig(env)).toThrowError(key);
  });

  it.each(["1", "5432", "65535"])(
    "유효한 포트 경계값 %s를 정수로 파싱한다",
    (portValue) => {
      const config = readDatabaseConfig({
        ...VALID_ENV,
        POSTGRES_PORT: portValue,
      });

      expect(config.port).toBe(Number(portValue));
    },
  );

  it.each([
    "0",
    "65536",
    "-1",
    "-5432",
    "5432.5",
    "abc",
    "5432abc",
    "NaN",
    "Infinity",
  ])("유효하지 않은 포트 %s이면 오류를 낸다", (portValue) => {
    expect(() =>
      readDatabaseConfig({ ...VALID_ENV, POSTGRES_PORT: portValue }),
    ).toThrowError("POSTGRES_PORT");
  });

  it("변수 누락 오류 문구에 비밀번호 값이 노출되지 않는다", () => {
    const env: Record<string, string | undefined> = { ...VALID_ENV };
    delete env.POSTGRES_HOST;

    let message = "";
    try {
      readDatabaseConfig(env);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }

    expect(message).not.toBe("");
    expect(message).not.toContain(VALID_ENV.POSTGRES_PASSWORD);
  });

  it("포트 오류 문구에 비밀번호 값이 노출되지 않는다", () => {
    let message = "";
    try {
      readDatabaseConfig({ ...VALID_ENV, POSTGRES_PORT: "99999" });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }

    expect(message).not.toBe("");
    expect(message).not.toContain(VALID_ENV.POSTGRES_PASSWORD);
  });
});
