# The API serves the compiled React app. Run docker build from the repository root.
ARG NODE_IMAGE=node:24-alpine
FROM ${NODE_IMAGE} AS deps
WORKDIR /srv
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install -g pnpm@12.11.2 && pnpm install --frozen-lockfile

FROM deps AS build
COPY apps ./apps
COPY packages ./packages
COPY tsconfig.json .
RUN pnpm build && pnpm prune --prod

FROM ${NODE_IMAGE}
WORKDIR /srv
ENV NODE_ENV=production
RUN apk add --no-cache chromium
RUN mkdir /images /keys && chown node:node /images /keys && chmod 700 /keys
COPY --from=build /srv/node_modules ./node_modules
COPY --from=build /srv/apps/api/dist ./dist
COPY --from=build /srv/apps/web/dist ./apps/web/dist
COPY apps/api/migrations ./apps/api/migrations
USER node
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=4s --start-period=5s --retries=4 \
  CMD ["node","-e","fetch('http://127.0.0.1:8080/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node","dist/main.mjs"]
