# syntax=docker/dockerfile:1.7
#
# IAS Florida API + worker image (one image, three ways to run it).
# Build from the ias-app/ folder:
#   docker build -f infra/Dockerfile -t ias-api .
# Run:
#   API only     docker run --env-file .env -p 4000:4000 ias-api
#   worker only  docker run --env-file .env ias-api node apps/api/dist/worker.js
#   both         docker run --env-file .env -p 4000:4000 ias-api infra/start.sh
#   migrations   docker run --env-file .env ias-api node apps/api/dist/db/migrate.js
#   provision    docker run --env-file .env ias-api node apps/api/dist/db/provision.js --via pg --owner "Name <email>"
#
# The image includes pg_dump/pg_restore 17 (PostgreSQL's official apt repo) for
# the daily backups; version 17 can dump a 16 or 17 server.

ARG NODE_VERSION=22

# ---------------------------------------------------------------- build
FROM node:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /app
# Every workspace manifest, so `npm ci` can read the lockfile; only the API's dependencies are installed.
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/ui/package.json packages/ui/
COPY apps/api/package.json apps/api/
COPY apps/team/package.json apps/team/
COPY apps/client/package.json apps/client/
RUN npm ci --workspace @ias/api --no-audit --no-fund
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN npm run build --workspace @ias/api

# ---------------------------------------------------------------- production dependencies
FROM node:${NODE_VERSION}-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/ui/package.json packages/ui/
COPY apps/api/package.json apps/api/
COPY apps/team/package.json apps/team/
COPY apps/client/package.json apps/client/
RUN npm ci --workspace @ias/api --omit=dev --no-audit --no-fund && mkdir -p apps/api/node_modules

# ---------------------------------------------------------------- runtime
FROM node:${NODE_VERSION}-bookworm-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl gnupg \
  && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc | gpg --dearmor -o /usr/share/keyrings/postgresql.gpg \
  && echo "deb [signed-by=/usr/share/keyrings/postgresql.gpg] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
  && apt-get update \
  && apt-get install -y --no-install-recommends postgresql-client-17 \
  && apt-get purge -y gnupg && apt-get autoremove -y \
  && rm -rf /var/lib/apt/lists/*

# HOST=0.0.0.0: the API must listen on the container's network interface (outside containers the API
# defaults to 127.0.0.1 unless NODE_ENV=production).
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4000 \
    PG_BIN_DIR=/usr/lib/postgresql/17/bin
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY --from=deps /app/apps/api/node_modules apps/api/node_modules
COPY --from=build /app/apps/api/package.json apps/api/package.json
COPY --from=build /app/apps/api/dist apps/api/dist
# dist/db/migrate.js finds dist/db/sql/guards.sql and apps/api/drizzle (committed migrations).
COPY --from=build /app/apps/api/src/db/sql/guards.sql apps/api/dist/db/sql/guards.sql
COPY --from=build /app/apps/api/drizzle apps/api/drizzle
COPY infra/start.sh infra/start.sh

USER node
EXPOSE 4000
CMD ["node", "apps/api/dist/server.js"]
