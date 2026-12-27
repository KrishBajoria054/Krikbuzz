FROM node:24-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl libgomp1 \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app/backend

FROM base AS classifier
RUN apt-get update && apt-get install -y --no-install-recommends curl
COPY backend/scripts/setup-chat.mjs scripts/
RUN node scripts/setup-chat.mjs

FROM base AS build
COPY backend/package*.json ./
RUN ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm ci --include=dev --no-audit --no-fund
COPY frontend/package*.json ../frontend/
RUN npm ci --prefix ../frontend --include=dev --no-audit --no-fund
COPY backend/ ./
RUN npm run build
COPY frontend/ ../frontend/
RUN npm run build --prefix ../frontend

FROM base AS runtime
ENV NODE_ENV=production
# The startup migration check uses the pinned Prisma CLI and migration files.
COPY --from=build /app/backend/node_modules ./node_modules
COPY --from=build /app/backend/dist ./dist
COPY --from=build /app/backend/prisma ./prisma
COPY --from=build /app/backend/package.json /app/backend/prisma.config.ts ./
COPY --from=build /app/frontend/dist ../frontend/dist
COPY --from=classifier /app/backend/.models ./.models
COPY backend/scripts/start-production.sh ./scripts/
USER node
EXPOSE 8080
# Keep the database private. Only start serving once pending migrations succeed.
CMD ["sh", "scripts/start-production.sh"]
