# syntax=docker/dockerfile:1
# Build context: repository root (see docker-compose.yml).
FROM node:22-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @stockwise/web --include-workspace-root --ignore-scripts
COPY tsconfig.base.json ./
COPY apps/web apps/web
RUN npm run build -w @stockwise/web

FROM caddy:2-alpine AS runtime
COPY infra/caddy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /repo/apps/web/dist /srv
EXPOSE 8080
# Probes Caddy serving the SPA itself; the API has its own healthcheck.
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/ || exit 1
