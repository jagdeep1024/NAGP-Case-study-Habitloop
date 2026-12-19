FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY backend/package.json backend/package.json
COPY web/package.json web/package.json
COPY infra/package.json infra/package.json
RUN npm ci --workspace backend --workspace web --include-workspace-root --no-audit
COPY backend backend
COPY web web
RUN npm run build -w @habitloop/backend && npm run build -w @habitloop/web
RUN npm prune --omit=dev --workspace backend --workspace web --no-audit && mkdir -p backend/node_modules web/node_modules

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/package.json package.json
COPY --from=build /app/backend/package.json backend/package.json
COPY --from=build /app/backend/node_modules backend/node_modules
COPY --from=build /app/web/package.json web/package.json
COPY --from=build /app/web/node_modules web/node_modules
COPY --from=build /app/backend/dist backend/dist
COPY --from=build /app/backend/migrations backend/migrations
COPY --from=build /app/web/build web/build
ADD --chmod=644 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /app/rds-ca.pem
ENV NODE_ENV=production
USER node
CMD ["node", "backend/dist/server.js"]
