# syntax=docker/dockerfile:1
FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json turbo.json tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile
COPY packages packages
COPY apps apps
RUN pnpm --filter @ledger/core build && pnpm --filter @ledger/api build && pnpm --filter @ledger/web build
RUN pnpm --filter @ledger/api deploy --prod --legacy /out

FROM node:22-alpine
ENV NODE_ENV=production PORT=3000 WEB_DIST=/app/web
RUN addgroup -S ledger && adduser -S ledger -G ledger
WORKDIR /app
COPY --from=build /out /app
COPY --from=build /repo/apps/api/dist /app/dist
COPY --from=build /repo/apps/api/drizzle /app/drizzle
COPY --from=build /repo/apps/web/dist /app/web
USER ledger
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --retries=5 CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1
CMD ["node", "dist/main.js"]
