# syntax=docker/dockerfile:1.7
# =============================================================================
# SIMRS v2 — Backend API (Node.js 24 + Express 5)  — N2-34
#
#   docker build -t simrs-backend ./backend                 (target bawaan: runtime)
#   docker build -t simrs-backup --target backup ./backend  (alat backup/restore + PITR)
#
# - Multi-stage: dependensi produksi saja (npm ci --omit=dev), tanpa tests/ & berkas .env.
# - Berjalan sebagai user non-root `node` (UID 1000); folder uploads/backups milik user tsb.
# - AUTO_MIGRATE=false: migrasi dijalankan sadar (docker compose run --rm backend node
#   scripts/migrate.js) setelah backup, bukan diam-diam saat container start.
# - HEALTHCHECK memakai /health/ready (cek database), bukan sekadar proses hidup.
# =============================================================================
ARG NODE_IMAGE=node:24.11.1-bookworm-slim
ARG MYSQL_IMAGE=mysql:8.4.3

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# optionalDependencies (redis adapter) ikut terpasang — dipakai hanya bila SOCKET_ADAPTER=redis.
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    AUTO_MIGRATE=false \
    PORT=4000 \
    TZ=Asia/Jakarta \
    UPLOAD_DIR=/app/uploads \
    BACKUP_DIR=/app/backups
WORKDIR /app
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node src ./src
COPY --chown=node:node database ./database
COPY --chown=node:node scripts ./scripts
RUN mkdir -p /app/uploads /app/backups && chown node:node /app/uploads /app/backups
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "src/server.js"]

# -----------------------------------------------------------------------------
# Alat backup: klien resmi MySQL 8.4 (mysqldump, mysql, mysqlbinlog — bukan klien MariaDB,
# agar --source-data & binlog MySQL 8 didukung) + biner Node yang sama dengan runtime.
# -----------------------------------------------------------------------------
FROM ${MYSQL_IMAGE} AS backup
COPY --from=runtime /usr/local/bin/node /usr/local/bin/node
# UID/GID 1000 = sama dengan user `node` di runtime → volume uploads/backups bisa dibaca/ditulis.
COPY --from=runtime --chown=1000:1000 /app /app
WORKDIR /app
ENV NODE_ENV=production BACKUP_DIR=/app/backups UPLOAD_DIR=/app/uploads HOME=/tmp \
    MYSQLDUMP_PATH=mysqldump MYSQL_PATH=mysql MYSQLBINLOG_PATH=mysqlbinlog
USER 1000:1000
ENTRYPOINT []
CMD ["node", "scripts/backup.js"]
