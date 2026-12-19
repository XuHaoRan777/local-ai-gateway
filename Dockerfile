FROM node:24-alpine AS dependencies
WORKDIR /srv
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install -g pnpm@12.11.2 && pnpm install --frozen-lockfile
FROM dependencies AS builder
COPY . .
RUN pnpm build && pnpm prune --prod
FROM node:24-alpine
WORKDIR /srv
COPY --from=builder /srv/node_modules ./node_modules
COPY --from=builder /srv/dist ./dist
COPY --from=builder /srv/apps/web/dist ./apps/web/dist
COPY apps/api/001.sql ./apps/api/
CMD ["node","dist/main.mjs"]
