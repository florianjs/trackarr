# Production Dockerfile for Trackarr
FROM node:26-alpine AS base
RUN apk add --no-cache ffmpeg

ARG TRACKER_HTTP_URL

ENV TRACKER_HTTP_URL=${TRACKER_HTTP_URL}


# Install dependencies only when needed
FROM base AS deps
RUN apk add --no-cache libc6-compat
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --only=production

# Rebuild the source code only when needed
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .

RUN npm ci
RUN npm run build

# Production image, copy all the files and run nuxt
FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nuxtjs

# Copy built application
COPY --from=builder --chown=nuxtjs:nodejs /app/.output ./.output

# Copy files needed for database migrations
COPY --from=builder --chown=nuxtjs:nodejs /app/package.json ./package.json
COPY --from=builder --chown=nuxtjs:nodejs /app/drizzle.config.ts ./drizzle.config.ts
COPY --from=builder --chown=nuxtjs:nodejs /app/server/db ./server/db
COPY --from=builder --chown=nuxtjs:nodejs /app/scripts/seed-categories.ts ./scripts/seed-categories.ts
COPY --from=builder --chown=nuxtjs:nodejs /app/scripts/index-seeds.ts ./scripts/
COPY --from=builder --chown=nuxtjs:nodejs /app/shared/utils/release/crossSeed.ts /app/shared/utils/release/torrent.ts ./shared/utils/release/
# Optional demo data, only loaded by npm run seed:demo
COPY --from=builder --chown=nuxtjs:nodejs /app/scripts/seed-demo.ts /app/scripts/demo-data.ts ./scripts/
COPY --from=builder --chown=nuxtjs:nodejs /app/scripts/demo-banners ./scripts/demo-banners
COPY --from=builder --chown=nuxtjs:nodejs /app/scripts/demo-posters ./scripts/demo-posters
COPY --from=builder --chown=nuxtjs:nodejs /app/server/utils/demo.ts /app/server/utils/panic.ts ./server/utils/
COPY --from=builder --chown=nuxtjs:nodejs /app/shared/utils/cosmetics.ts /app/shared/utils/profileScenes.ts ./shared/utils/
COPY --from=builder --chown=nuxtjs:nodejs /app/i18n/locales/fr/app.json ./i18n/locales/fr/
COPY --from=builder --chown=nuxtjs:nodejs /app/scripts/db-push.sh ./scripts/db-push.sh
COPY --from=builder --chown=nuxtjs:nodejs /app/scripts/with-migration-lock.mjs ./scripts/with-migration-lock.mjs
COPY --from=builder --chown=nuxtjs:nodejs /app/scripts/apply-sql-migrations.mjs ./scripts/apply-sql-migrations.mjs
COPY --from=builder --chown=nuxtjs:nodejs /app/scripts/entrypoint.sh ./scripts/entrypoint.sh
COPY --from=builder --chown=nuxtjs:nodejs /app/node_modules ./node_modules


RUN mkdir -p /app/public/uploads && \
    chown -R nuxtjs:nodejs /app/public/uploads

RUN chmod +x ./scripts/db-push.sh ./scripts/entrypoint.sh

USER nuxtjs

EXPOSE 3000

ENV NUXT_HOST=0.0.0.0
ENV NUXT_PORT=3000

ENTRYPOINT ["./scripts/entrypoint.sh"]
