FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production ATRIUM_SERVE_WEB=true ATRIUM_BIND_HOST=0.0.0.0 PORT=3000
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY --from=build /app/drizzle ./drizzle
RUN install -d -m 0700 -o node -g node /var/lib/atrium
USER node
EXPOSE 3000
CMD ["node", "dist/api/api/main.js"]
