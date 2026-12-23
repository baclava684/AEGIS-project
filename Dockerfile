# Minimal container image for AEGIS (zero runtime dependencies).
# Local start:
#   docker build -t aegis .
#   docker run --rm --name aegis -p 127.0.0.1:3000:3000 -v aegis-data:/app/data aegis
#   docker exec aegis cat /app/data/admin-key.txt   # administrator key, created at the first start
# In production, provide the secrets and the public URL, and enable the strict checks:
#   docker run --rm -p 3000:3000 \
#     -e NODE_ENV=production -e COOKIE_SECURE=true \
#     -e SITE_URL="https://exemple.org" \
#     -e SESSION_SECRET="$(openssl rand -hex 32)" \
#     -e DEFAULT_ADMIN_API_KEY="$(openssl rand -hex 32)" \
#     -v aegis-data:/app/data aegis
FROM node:22-bookworm-slim

WORKDIR /app

# node:sqlite is native in Node 22 (still reported as experimental by Node).
ENV NODE_ENV=development \
    HOST=0.0.0.0 \
    PORT=3000 \
    DB_PATH=/app/data/aegis.db \
    OBSIDIAN_VAULT_PATH=/app/data/vault \
    VAULT_BACKUP_DIR=/app/data/backups

COPY package.json package-lock.json ./
# No runtime dependency: the development tools are not needed in the image.
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY . .
RUN mkdir -p /app/data && chown -R node:node /app

USER node
EXPOSE 3000
VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/server.js"]
