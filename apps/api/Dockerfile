FROM node:22-slim
WORKDIR /app
RUN corepack enable
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml* tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY packages/schemas/package.json packages/schemas/
RUN pnpm install --filter @sbi/api... --frozen-lockfile
COPY packages/schemas packages/schemas
COPY apps/api apps/api
COPY database/migrations database/migrations
WORKDIR /app/apps/api
EXPOSE 4000
# Apply pending migrations, then start (single API instance; node-pg-migrate takes an advisory lock).
CMD ["sh", "-c", "pnpm migrate && exec pnpm start"]
