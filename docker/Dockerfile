# syntax=docker/dockerfile:1
FROM node:26-alpine AS build
ENV CI=true
# Node 26 no longer bundles corepack; install the pinned pnpm directly.
RUN npm install -g pnpm@10.0.0
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json turbo.json tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile
COPY packages packages
COPY apps apps
# The web build reads the release version from the newest CHANGELOG heading.
COPY CHANGELOG.md ./
RUN pnpm --filter @cash-habibi/core build && pnpm --filter @cash-habibi/api build && pnpm --filter @cash-habibi/web build
# Keep production dependencies of the API only; the web app is already built to static files.
RUN --mount=type=cache,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile --prod --filter @cash-habibi/api...

FROM node:26-alpine
ENV NODE_ENV=production PORT=3000 ATTACHMENTS_DIR=/data/attachments BACKUP_DIR=/data/backups
WORKDIR /app
COPY --from=build /repo/node_modules ./node_modules
COPY --from=build /repo/packages/core/package.json ./packages/core/package.json
COPY --from=build /repo/packages/core/dist ./packages/core/dist
COPY --from=build /repo/packages/core/node_modules ./packages/core/node_modules
COPY --from=build /repo/apps/api/package.json ./apps/api/package.json
COPY --from=build /repo/apps/api/dist ./apps/api/dist
COPY --from=build /repo/apps/api/drizzle ./apps/api/drizzle
COPY --from=build /repo/apps/api/node_modules ./apps/api/node_modules
COPY --from=build /repo/apps/web/dist ./apps/web/dist
COPY --from=build /repo/CHANGELOG.md ./CHANGELOG.md
ENV WEB_DIST=/app/apps/web/dist
# pg_dump for in-app backups (ADR 0021); matches the postgres:16 database image.
RUN apk add --no-cache postgresql18-client
RUN addgroup -S ledger && adduser -S ledger -G ledger && mkdir -p /data/attachments /data/backups && chown ledger:ledger /data/attachments /data/backups
USER ledger
WORKDIR /app/apps/api
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --retries=5 CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1
CMD ["node", "dist/main.js"]
