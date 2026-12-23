# syntax=docker/dockerfile:1.7
# =============================================================================
# SIMRS v2 — Frontend (Next.js 16)  — N2-34
#
#   docker build -t simrs-frontend --build-arg BACKEND_URL=http://backend:4000 ./frontend
#
# - BACKEND_URL dibaca next.config.ts saat BUILD (rewrites /api, /files, /socket.io dibekukan ke
#   manifest) → wajib diberikan sebagai build-arg = alamat backend DARI DALAM jaringan container.
# - Multi-stage; runtime berjalan sebagai user non-root `node`.
# - ENABLE_HSTS=true hanya bila situs diakses lewat HTTPS (reverse proxy TLS di depan).
# =============================================================================
ARG NODE_IMAGE=node:24.11.1-bookworm-slim

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY scripts ./scripts
COPY public ./public
RUN npm ci --no-audit --no-fund && npm cache clean --force

FROM ${NODE_IMAGE} AS build
WORKDIR /app
ARG BACKEND_URL=http://backend:4000
ARG NEXT_PUBLIC_SOCKET_URL=
ARG ENABLE_HSTS=false
ENV BACKEND_URL=${BACKEND_URL} \
    NEXT_PUBLIC_SOCKET_URL=${NEXT_PUBLIC_SOCKET_URL} \
    ENABLE_HSTS=${ENABLE_HSTS} \
    NEXT_TELEMETRY_DISABLED=1 \
    NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 TZ=Asia/Jakarta
# Dependensi lengkap disalin (next.config.ts dimuat ulang saat `next start`).
COPY --from=build --chown=node:node /app/package.json /app/package-lock.json /app/next.config.ts ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/.next ./.next
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/login').then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))"
CMD ["node", "node_modules/next/dist/bin/next", "start", "-p", "3000"]
