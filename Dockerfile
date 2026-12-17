# ===== Stage 1: Build Frontend & Backend + Native SQLite Module =====
FROM node:22-alpine AS builder

WORKDIR /app

# Build tools required for compiling better-sqlite3 on Alpine
RUN apk add --no-cache python3 make g++

COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi

COPY tsconfig.json tsconfig.server.json vite.config.ts index.html ./
COPY public ./public
COPY src ./src
COPY server ./server

RUN npm run build && npm prune --omit=dev

# ===== Stage 2: Minimal Production Runtime =====
FROM node:22-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000
ENV DB_PATH=/app/data/library.db

# NOTE: The runtime container drops privileges to `USER node` (UID 1000 / GID 1000).
# When bind-mounting a host directory to `/app/data` on Linux (e.g., `./data:/app/data`),
# ensure the host directory exists and is writable by UID 1000 (`chown -R 1000:1000 ./data`)
# so SQLite can create/open `library.db` and its WAL sidecar files (`-wal`, `-shm`).
RUN mkdir -p /app/data && chown -R node:node /app

COPY --from=builder --chown=node:node /app/package.json ./package.json
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/dist ./dist
COPY --from=builder --chown=node:node /app/dist-server ./dist-server

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist-server/server/index.js"]
