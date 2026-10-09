FROM node:22-slim AS base
RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && npm install -g npm@11
WORKDIR /app

FROM base AS build
COPY package*.json ./
COPY prisma ./prisma
# package-lock.json is optional (it may be gitignored): reproducible install when present
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi
COPY . .
RUN npx prisma generate && npm run build && npm prune --omit=dev

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/prisma ./prisma
COPY --chown=node:node package.json ./
USER node
EXPOSE 3000
# Apply pending migrations, then start. (prisma is a runtime dependency for this reason.)
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/main.js"]
