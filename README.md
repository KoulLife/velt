# Velt

자산, 현금 흐름, 순자산을 한곳에서 관리하는 개인 자산관리 서비스입니다. 지금은 기본 구조만 있고 기능은 준비 중입니다.

## 준비물

- [Docker Desktop](https://www.docker.com/products/docker-desktop/) (켜져 있어야 합니다)
- 개발할 때만: Node.js 26.15.1 이상의 26 버전

## 처음 실행하기

1. 저장소를 받은 폴더에서 설정 파일을 만듭니다.

   ```bash
   cp .env.example .env
   ```

2. `.env`를 열어 두 값을 적습니다.

   - `POSTGRES_PASSWORD`: 데이터베이스 비밀번호. 영문과 숫자만 씁니다.
   - `BETTER_AUTH_SECRET`: 로그인에 쓰는 비밀 값. 만드는 명령은 `.env` 안에 있습니다.

   이미 `.env`가 있다면 `.env.example`의 `BETTER_AUTH_SECRET`과 `BETTER_AUTH_URL`을 옮겨 적습니다.

3. 실행합니다. 처음에는 이미지를 받고 빌드하느라 몇 분 걸릴 수 있습니다.

   ```bash
   docker compose up
   ```

4. 브라우저에서 확인합니다.

   - 첫 화면: <http://127.0.0.1:3000> (`localhost`로 열면 가입과 로그인이 되지 않습니다)
   - 상태 확인: <http://127.0.0.1:3000/api/health> (`{"status":"ok","database":"ok"}`가 나오면 정상)

Velt가 켜지기 전에 표 변경이 자동으로 적용됩니다. 적용하지 못하면 Velt는 켜지지 않고 이유가 나옵니다.

끝낼 때는 `Ctrl+C`를 누르고 `docker compose down`을 실행합니다. 데이터는 볼륨에 남아 다음에 켜도 그대로입니다.

> `docker compose down -v`는 저장된 데이터까지 모두 지웁니다.

코드를 새로 받은 뒤에는 `docker compose up --build`로 다시 빌드합니다.

## 개발하기

PostgreSQL만 Docker로 켜고 Velt는 PC에서 실행합니다. `.env`는 위와 같이 먼저 만듭니다.

```bash
npm ci
npm run db:up
npm run db:migrate
npm run dev
```

`docker compose up`으로 켠 Velt가 3000번 포트를 쓰고 있으면 `docker compose stop web`으로 먼저 끕니다.

| 명령 | 하는 일 |
|---|---|
| `npm run dev` | 개발 서버 실행 |
| `npm run build` / `npm run start` | 빌드 / 빌드한 결과 실행 |
| `npm run typecheck` | 타입 검사 |
| `npm run lint` | 코드 규칙 검사 |
| `npm run test` | 테스트 실행 (PostgreSQL이 켜져 있어야 합니다) |
| `npm run test:e2e` | 실제 브라우저(Chrome)로 가입과 로그인 확인. `npm run build`를 먼저 실행합니다 |
| `npm run db:up` | 개발용 PostgreSQL 켜기 |
| `npm run db:generate` | 표 구조 변경을 SQL 파일로 만들기 |
| `npm run db:migrate` | 만든 SQL을 데이터베이스에 적용 |

## 폴더 구조

```
src/app/      화면, API와 MCP 입구
src/server/   계산, 저장 (Next.js에 의존하지 않음). 표 구조 변경 기록은 db/migrations/
src/shared/   함께 쓰는 데이터 형식
tests/        테스트
```

개발 규칙은 [AGENTS.md](AGENTS.md)를 봅니다.
