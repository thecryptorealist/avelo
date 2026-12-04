FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY contracts/ contracts/
COPY scripts/ scripts/
RUN npm run compile:contracts && npm prune --omit=dev

FROM node:22-bookworm-slim
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/artifacts ./artifacts
COPY *.mjs package.json ./
COPY public/ public/
RUN mkdir -p /data && chown node:node /data
USER node
ENV LETRONNA_DATA_DIR=/data
EXPOSE 3210
CMD ["node","server.mjs"]
