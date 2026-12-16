# Image de conteneur minimale pour Méridien (zéro dépendance runtime).
# Démarrage local :
#   docker build -t meridien .
#   docker run --rm -p 127.0.0.1:3000:3000 -v meridien-data:/app/data meridien
# En production, fournir les secrets, l'URL publique et activer les contrôles stricts :
#   docker run --rm -p 3000:3000 \
#     -e NODE_ENV=production -e COOKIE_SECURE=true \
#     -e SITE_URL="https://exemple.org" \
#     -e SESSION_SECRET="$(openssl rand -hex 32)" \
#     -e DEFAULT_ADMIN_API_KEY="$(openssl rand -hex 32)" \
#     -v meridien-data:/app/data meridien
FROM node:22-bookworm-slim

WORKDIR /app

# node:sqlite est natif dans Node 22 (encore signalé expérimental par Node).
ENV NODE_ENV=development \
    HOST=0.0.0.0 \
    PORT=3000 \
    DB_PATH=/app/data/meridien.db \
    OBSIDIAN_VAULT_PATH=/app/data/vault \
    VAULT_BACKUP_DIR=/app/data/backups

COPY package.json package-lock.json ./
# Aucune dépendance runtime : les outils de développement ne sont pas nécessaires dans l'image.
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY . .
RUN mkdir -p /app/data && chown -R node:node /app

USER node
EXPOSE 3000
VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/server.js"]
