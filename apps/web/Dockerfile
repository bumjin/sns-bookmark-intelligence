FROM node:22-slim
WORKDIR /app
RUN corepack enable
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml tsconfig.base.json ./
COPY apps/web/package.json apps/web/
COPY packages/schemas/package.json packages/schemas/
RUN pnpm install --filter @sbi/web... --frozen-lockfile
COPY packages/schemas packages/schemas
COPY apps/web apps/web
# Rewrites are resolved at build time, so the API address is baked in here.
ARG API_INTERNAL_URL=http://api:4000
ENV API_INTERNAL_URL=${API_INTERNAL_URL}
RUN pnpm --filter @sbi/web build
ENV NODE_ENV=production
EXPOSE 3000
CMD ["pnpm", "--filter", "@sbi/web", "exec", "next", "start", "-p", "3000"]
