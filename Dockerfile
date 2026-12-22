# syntax=docker/dockerfile:1.7
# Multi-arch (linux/amd64, linux/arm64) production Dockerfile for OpenTelematics (Node 24 Alpine).
# Uses Node 24's built-in node:sqlite — zero native node-gyp compilation required.

FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS builder
WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json tsconfig.json ./
COPY packages ./packages
COPY apps ./apps

RUN npm ci
RUN npm run build
RUN npm --workspace=@opentelematics/web run build
# Keep only what the Node server needs at runtime
RUN rm -rf node_modules apps/*/node_modules packages/*/node_modules \
  && npm ci --omit=dev --workspace=@opentelematics/node \
  && rm -rf apps/cloudflare apps/demo apps/web/src

FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV DATA_DIR=/data
ENV DEMO_MODE=false

# Owned by root, so the running server cannot change its own code; only /data is writable
COPY --from=builder /app/package.json /app/package-lock.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages ./packages
COPY --from=builder /app/apps ./apps

RUN mkdir -p /data && chown node:node /data
USER node

VOLUME ["/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

CMD ["node", "apps/node/dist/index.js"]
