import { eq } from "drizzle-orm";
import { getDatabase, type Database } from "@/server/db/client";
import { user } from "@/server/db/schema";
import {
  normalizeEmail,
  validateSignUp,
  type AuthErrorCode,
  type AuthResult,
  type Credentials,
} from "@/shared/auth";
import { getAuth, type Auth } from "./auth";
import { readAuthConfig } from "./config";
import { logAuthError } from "./log";
import { beginLoginAttempt, cancelLoginAttempt } from "./login-lock";
import { findSessionUser } from "./session";

const BODY_MAX_BYTES = 8 * 1024;
/** 브라우저가 허용하는 가장 긴 기간입니다. */
const COOKIE_MAX_AGE = 400 * 24 * 60 * 60;

const STATUS: Record<AuthErrorCode, number> = {
  invalid_email: 400,
  password_too_short: 400,
  password_too_long: 400,
  email_taken: 409,
  invalid_credentials: 401,
  rate_limited: 429,
  unavailable: 503,
};

type Context = { auth: Auth; database: Database; headers: Headers };

/**
 * 열어 둔 세 경로만 처리하고 나머지 Better Auth 경로는 404로 막습니다.
 * 응답은 항상 `AuthResult`이며 로그인 토큰이나 회원 정보를 담지 않습니다.
 */
export async function handleAuthRequest(request: Request, path: string): Promise<Response> {
  const action = ACTIONS.get(path);
  if (!action) return new Response("Not Found", { status: 404 });

  try {
    const { origin } = readAuthConfig(process.env);
    // 제한 횟수를 세기 전에 거절해, 다른 사이트가 횟수를 대신 써 버리지 못하게 합니다.
    if (request.headers.get("origin") !== origin) {
      console.error(`[auth] 다른 주소에서 온 요청을 거절했습니다. BETTER_AUTH_URL은 ${origin}입니다.`);
      return fail("unavailable", 403);
    }

    const body = await readJson(request);
    if (body === undefined) return fail("unavailable", 400);

    return await action({ auth: getAuth(), database: getDatabase(), headers: request.headers }, body);
  } catch (error) {
    logAuthError("요청 처리 실패", error);
    return fail("unavailable");
  }
}

async function signUp(context: Context, body: unknown): Promise<Response> {
  const credentials = readCredentials(body);
  if (!credentials) return fail("unavailable", 400);
  const invalid = validateSignUp(credentials);
  if (invalid) return fail(invalid);

  const email = normalizeEmail(credentials.email);
  const response = await callBetterAuth(context, "sign-up/email", {
    name: "",
    email,
    password: credentials.password,
  });
  if (response.ok) return succeed(response);

  switch (await readErrorCode(response)) {
    case "INVALID_EMAIL":
    case "VALIDATION_ERROR":
      return fail("invalid_email");
    case "PASSWORD_TOO_SHORT":
      return fail("password_too_short");
    case "PASSWORD_TOO_LONG":
      return fail("password_too_long");
    case "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL":
      return fail("email_taken");
    case "FAILED_TO_CREATE_USER": {
      // 같은 이메일로 동시에 가입하면 늦은 쪽은 이 오류를 받습니다.
      const [existing] = await context.database.db
        .select({ id: user.id })
        .from(user)
        .where(eq(user.email, email));
      return fail(existing ? "email_taken" : "unavailable");
    }
    default:
      return fail(response.status === 429 ? "rate_limited" : "unavailable");
  }
}

async function signIn(context: Context, body: unknown): Promise<Response> {
  const credentials = readCredentials(body);
  if (!credentials) return fail("unavailable", 400);

  const attempt = await beginLoginAttempt(context.database, credentials.email);
  if (!attempt) return fail("rate_limited");

  const response = await callBetterAuth(context, "sign-in/email", {
    email: normalizeEmail(credentials.email),
    password: credentials.password,
  });
  // 400은 이메일 형식이나 비밀번호 길이가 맞지 않는 경우로, 틀린 비밀번호와 똑같이 다룹니다.
  if (response.status === 400 || response.status === 401) return fail("invalid_credentials");

  await cancelLoginAttempt(context.database, attempt);
  if (response.ok) return succeed(response);
  return fail(response.status === 429 ? "rate_limited" : "unavailable");
}

async function signOut(context: Context): Promise<Response> {
  const response = await callBetterAuth(context, "sign-out", {});
  if (!response.ok) return fail(response.status === 429 ? "rate_limited" : "unavailable");
  // Better Auth는 로그인 기록을 지우지 못해도 성공이라고 답하므로 직접 확인합니다.
  if (await findSessionUser(context.headers)) return fail("unavailable");
  return succeed(response);
}

const ACTIONS = new Map<string, (context: Context, body: unknown) => Promise<Response>>([
  ["sign-up/email", signUp],
  ["sign-in/email", signIn],
  ["sign-out", signOut],
]);

/** 사용자가 보낸 본문은 넘기지 않고, 확인한 값만 새로 만들어 보냅니다. */
function callBetterAuth({ auth, headers }: Context, path: string, body: object): Promise<Response> {
  const forwarded = new Headers({ "content-type": "application/json" });
  for (const name of ["cookie", "origin", "user-agent"]) {
    const value = headers.get(name);
    if (value !== null) forwarded.set(name, value);
  }
  return auth.handler(
    new Request(`${auth.options.baseURL}/api/auth/${path}`, {
      method: "POST",
      headers: forwarded,
      body: JSON.stringify(body),
    }),
  );
}

function succeed(source: Response): Response {
  const response = Response.json({ ok: true } satisfies AuthResult, {
    headers: { "Cache-Control": "no-store" },
  });
  for (const cookie of source.headers.getSetCookie()) {
    // 만료는 데이터베이스가 정합니다(마지막 사용부터 30일). 화면을 그릴 때는 쿠키를 다시
    // 보낼 수 없어서, 계속 쓰는데도 쿠키가 먼저 사라지지 않도록 쿠키 기간만 길게 둡니다.
    response.headers.append(
      "Set-Cookie",
      cookie.replace(/Max-Age=[1-9]\d*/i, `Max-Age=${COOKIE_MAX_AGE}`),
    );
  }
  return response;
}

function fail(code: AuthErrorCode, status = STATUS[code]): Response {
  return Response.json({ ok: false, code } satisfies AuthResult, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function readCredentials(body: unknown): Credentials | null {
  if (typeof body !== "object" || body === null) return null;
  if (!("email" in body) || typeof body.email !== "string") return null;
  if (!("password" in body) || typeof body.password !== "string") return null;
  return { email: body.email, password: body.password };
}

/** 너무 크거나 JSON이 아니면 `undefined`입니다. */
async function readJson(request: Request): Promise<unknown> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength;
    if (size > BODY_MAX_BYTES) return undefined;
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return undefined;
  }
}

async function readErrorCode(response: Response): Promise<string | undefined> {
  const body: unknown = await response.json().catch(() => null);
  return typeof body === "object" && body !== null && "code" in body && typeof body.code === "string"
    ? body.code
    : undefined;
}
