# Container image for Railway (or any Docker host).
# Railway: add a Postgres database, set DATABASE_URL, SESSION_SECRET, APP_URL and STORAGE_DIR,
# and mount a volume at /data so receipts and journal files survive redeploys.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    STORAGE_DIR=/data/storage \
    PORT=3000
COPY --from=build /app ./
EXPOSE 3000
CMD ["npm", "start"]
