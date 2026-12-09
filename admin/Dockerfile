# Build the web app and bundle the server, then ship only production dependencies.
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY server ./server
COPY web ./web
RUN npm run build:web && npm run build:server

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY server/assets ./server/assets
USER node
EXPOSE 8080
CMD ["node", "dist/server/index.mjs"]
