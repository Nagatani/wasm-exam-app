# Containerized "operational" build of the whole app: server/src/index.ts
# does consolidated serving (API + the frontend's static build, one process,
# one port) — this image just packages that. See docker-compose.prod.yml for
# how it's actually run, and CLAUDE.md "Containerized operational deployment"
# for why this exists (in short: it lets `server` reach `judge` over a
# Docker-internal network instead of a host-published port, which is what
# makes judge's outbound network access blockable — see docs/operations.md).
#
# Build context is the REPO ROOT, not server/ — this needs both the frontend
# source (src/, index.html, vite.config.ts, ...) and server/ itself:
#   docker build -f server/Dockerfile .
# (docker-compose.prod.yml's `server` service does this for you.)

# ---- 1. frontend build -----------------------------------------------------
# Debian/glibc (not Alpine) specifically for this stage: Vite/oxlint's native
# optional dependencies (@rolldown/binding-*, @oxlint/binding-*) are more
# reliably available for glibc than musl — see CLAUDE.md's Node-version note
# for the broader native-binding fragility this project already works around.
# Only this stage's *output* (static files) is copied forward; its toolchain
# never reaches the runtime image.
# Node 22.13+: the server loads shared/ and judge/runner/shared/ with
# require(esm), which 22.12 still flags with an ExperimentalWarning.
FROM node:22.13-slim AS frontend-build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.app.json tsconfig.node.json vite.config.ts index.html ./
COPY public ./public
COPY src ./src
# Runner code shared by the browser and the judge (src/runner imports it),
# and code/types shared with the server (shared/README.md).
COPY judge/runner/shared ./judge/runner/shared
COPY shared ./shared
# Same-origin relative API paths (`fetch("/api/...")`) — this build is always
# served by this same server/port, whatever host it ends up on. Mirrors
# .env.production; see CLAUDE.md "Consolidated serving".
ENV VITE_API_BASE_URL=""
# SELF_HOST_RUNTIMES=1: the browser loads Pyodide / Monaco / clang from this
# server's /runtimes (filled by the `runtimes` stage below) instead of public
# CDNs. See docs/operations.md.
ARG SELF_HOST_RUNTIMES=0
RUN if [ "$SELF_HOST_RUNTIMES" = "1" ]; then export VITE_RUNTIMES_BASE_URL=/runtimes; fi \
 && npm run build

# ---- 2. server build --------------------------------------------------------
FROM node:22.13-alpine AS server-build
WORKDIR /app/server
# Prisma's query engine needs a real OpenSSL on Alpine.
RUN apk add --no-cache openssl
COPY server/package.json server/package-lock.json ./
RUN npm ci
COPY server/tsconfig.json ./
COPY server/prisma ./prisma
COPY server/src ./src
# Code shared with the frontend and the judge (src/ imports it; .d.ts for tsc).
COPY judge/runner/shared /app/judge/runner/shared
COPY shared /app/shared
# Must generate the Prisma Client *before* tsc — src/**/*.ts imports types
# from it (@prisma/client), so building first fails with "has no exported
# member" for every model/enum.
RUN npm run prisma:generate
RUN npm run build

# ---- 2b. self-hosted browser runtimes (optional) ---------------------------
# Downloads Pyodide / Monaco (npm) and clang (.webc, SHA-256 pinned) — about
# 135MB — only when SELF_HOST_RUNTIMES=1; otherwise an empty directory, and the
# frontend (built without VITE_RUNTIMES_BASE_URL) keeps using the CDNs.
FROM node:22.13-slim AS runtimes
WORKDIR /app
COPY scripts/fetch-runtimes.mjs ./scripts/
COPY src/runner/runtimeVersions.js ./src/runner/
COPY judge/runner/shared/limits.js ./judge/runner/shared/
ARG SELF_HOST_RUNTIMES=0
RUN if [ "$SELF_HOST_RUNTIMES" = "1" ]; then node scripts/fetch-runtimes.mjs /out; else mkdir -p /out; fi

# ---- 3. runtime -------------------------------------------------------------
FROM node:22.13-alpine AS runtime
RUN apk add --no-cache openssl
WORKDIR /app
ENV NODE_ENV=production
# Increase libuv threadpool for concurrent scrypt password hashing (login /
# first-time password change rushes) without starving fs/DNS operations.
ENV UV_THREADPOOL_SIZE=16
# Production-only deps, installed fresh here (not copied from server-build)
# so devDependencies (tsx, typescript, @types/*) never reach the image. The
# prisma CLI is a production dependency: docker-start.sh runs
# `prisma migrate deploy` before the server starts.
COPY server/package.json server/package-lock.json ./server/
RUN npm --prefix server ci --omit=dev
# server/src and server/dist sit at the same depth under server/, and the
# frontend build sits one level above that — see server/src/index.ts's
# CLIENT_DIST_PATH comment. This layout reproduces that on purpose; don't
# rearrange it without updating that resolution.
COPY --from=server-build /app/server/dist ./server/dist
COPY --from=server-build /app/server/node_modules/.prisma ./server/node_modules/.prisma
COPY --from=server-build /app/server/prisma ./server/prisma
COPY --from=frontend-build /app/dist ./dist
# Loaded at runtime by server/dist (require(esm)); the same relative paths as
# from server/src.
COPY judge/runner/shared ./judge/runner/shared
COPY shared ./shared
# lib/runtimes.ts's default RUNTIMES_DIR (server/dist/../runtimes).
COPY --from=runtimes /out ./server/runtimes
COPY server/scripts/docker-start.sh ./server/scripts/docker-start.sh

# Statement-image uploads (lib's default UPLOADS_DIR, server/dist/../uploads),
# owned by the unprivileged user below. docker-compose.prod.yml mounts a named
# volume here; a new volume copies this directory's ownership, so without it
# the volume would be root-owned and every upload would fail with EACCES.
RUN mkdir -p /app/server/uploads && chown node:node /app/server/uploads

# Unprivileged (the base image ships a `node` user/group at uid/gid 1000).
USER node

EXPOSE 4000
# Applies pending migrations (MIGRATE_ON_START=false skips), then runs
# `node server/dist/index.js`.
CMD ["sh", "/app/server/scripts/docker-start.sh"]
