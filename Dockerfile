FROM node:26.15.1-trixie-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS build
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY . .
RUN npm run build

FROM base AS production-deps
COPY package.json package-lock.json .npmrc ./
# better-auth가 선택 항목으로 적어 둔 개발 도구(drizzle-kit, vitest 등)까지 빼려면 optional도 제외해야 합니다.
RUN npm ci --omit=dev --omit=optional

FROM base
ENV NODE_ENV=production
COPY --from=production-deps /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/.next ./.next
COPY --from=build /app/src/server/db/migrations ./src/server/db/migrations
COPY package.json ./
USER node
EXPOSE 3000
# 컨테이너 밖에서 접속할 수 있게 0.0.0.0으로 엽니다. PC의 포트는 compose.yaml에서 127.0.0.1로 제한합니다.
CMD ["node_modules/.bin/next", "start", "-H", "0.0.0.0"]
