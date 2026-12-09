FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src
COPY public ./public
COPY labs ./labs
USER node
EXPOSE 8080
CMD ["node", "src/server.js"]
