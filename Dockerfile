# ---- build
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

# ---- runtime
FROM node:22-alpine
LABEL org.opencontainers.image.title="Deskwise" \
      org.opencontainers.image.description="Arbeitsplatz- und Anwesenheitsplanung für hybride Teams" \
      org.opencontainers.image.source="https://github.com/AFK4You/Deskwise" \
      org.opencontainers.image.licenses="AGPL-3.0-or-later"
ENV NODE_ENV=production PORT=3000 TZ=Europe/Berlin
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/server/package.json ./server/
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/server/migrations ./server/migrations
COPY --from=build /app/web/dist ./web/dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "server/dist/index.js"]
