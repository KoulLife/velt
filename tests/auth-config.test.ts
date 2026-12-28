import { describe, expect, it } from "vitest";
import { readAuthConfig } from "@/server/auth/config";

const VALID_SECRET_32 = "a".repeat(32);
const VALID_ENV = {
  BETTER_AUTH_SECRET: VALID_SECRET_32,
  BETTER_AUTH_URL: "http://127.0.0.1:3000",
};

describe("readAuthConfig", () => {
  it("32자 비밀 값과 경로 없는 http/https 주소를 정상 파싱한다", () => {
    expect(readAuthConfig(VALID_ENV)).toEqual({
      secret: VALID_SECRET_32,
      origin: "http://127.0.0.1:3000",
    });

    expect(
      readAuthConfig({
        BETTER_AUTH_SECRET: "b".repeat(64),
        BETTER_AUTH_URL: "https://velt.example.com",
      }),
    ).toEqual({
      secret: "b".repeat(64),
      origin: "https://velt.example.com",
    });
  });

  it("BETTER_AUTH_SECRET이 없거나 공백만 있으면 오류를 내고 값을 노출하지 않는다", () => {
    expect(() => readAuthConfig({ BETTER_AUTH_URL: VALID_ENV.BETTER_AUTH_URL })).toThrowError(
      "BETTER_AUTH_SECRET",
    );
    expect(() =>
      readAuthConfig({ BETTER_AUTH_SECRET: "   ", BETTER_AUTH_URL: VALID_ENV.BETTER_AUTH_URL }),
    ).toThrowError("BETTER_AUTH_SECRET");
  });

  it("BETTER_AUTH_SECRET이 31자이면 오류를 내고 비밀 값을 오류 문구에 담지 않는다", () => {
    const shortSecret = "secret_31_chars_sensitive_12345";
    expect(shortSecret).toHaveLength(31);

    let message = "";
    try {
      readAuthConfig({ BETTER_AUTH_SECRET: shortSecret, BETTER_AUTH_URL: VALID_ENV.BETTER_AUTH_URL });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }

    expect(message).toContain("BETTER_AUTH_SECRET");
    expect(message).not.toContain(shortSecret);
  });

  it("BETTER_AUTH_URL이 없거나 공백이면 오류를 낸다", () => {
    expect(() => readAuthConfig({ BETTER_AUTH_SECRET: VALID_SECRET_32 })).toThrowError(
      "BETTER_AUTH_URL",
    );
    expect(() =>
      readAuthConfig({ BETTER_AUTH_SECRET: VALID_SECRET_32, BETTER_AUTH_URL: "   " }),
    ).toThrowError("BETTER_AUTH_URL");
  });

  it.each([
    "http://127.0.0.1:3000/app",
    "https://velt.example.com/api/auth",
    "http://127.0.0.1:3000?next=1",
    "http://127.0.0.1:3000#hash",
    "ftp://127.0.0.1:3000",
    "not-a-url",
  ])("BETTER_AUTH_URL이 %s처럼 경로가 있거나 잘못된 형식이면 오류를 내고 값을 노출하지 않는다", (badUrl) => {
    let message = "";
    try {
      readAuthConfig({ BETTER_AUTH_SECRET: VALID_SECRET_32, BETTER_AUTH_URL: badUrl });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }

    expect(message).toContain("BETTER_AUTH_URL");
    expect(message).not.toContain(badUrl);
    expect(message).not.toContain(VALID_SECRET_32);
  });
});
