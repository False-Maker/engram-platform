# Build stage
FROM node:22-slim AS builder
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10 --activate

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.json ./
COPY packages/ ./packages/
COPY core/ ./core/
COPY adapters/ ./adapters/
COPY services/ ./services/
COPY apps/ ./apps/

RUN pnpm install --frozen-lockfile
RUN pnpm build

# Runtime stage
FROM node:22-slim AS runtime
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10 --activate

COPY --from=builder /app/package.json /app/pnpm-workspace.yaml /app/pnpm-lock.yaml ./
COPY --from=builder /app/packages/ ./packages/
COPY --from=builder /app/core/ ./core/
COPY --from=builder /app/adapters/ ./adapters/
COPY --from=builder /app/services/ ./services/
COPY --from=builder /app/apps/ ./apps/

RUN pnpm install --frozen-lockfile --prod

ENV NODE_ENV=production
EXPOSE 3030

CMD ["node", "apps/gateway/dist/diagnostic-server.js"]
