# Cloudflare Containers run linux/amd64 only; wrangler sets the platform on deploy.

# bcrypt is a native addon, so the deps stage carries the build toolchain.
FROM node:24-bookworm-slim AS deps
WORKDIR /app
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
WORKDIR /app
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
RUN npm run build

# Reinstalled without devDependencies, against the same glibc as the runtime.
FROM deps AS prod-deps
WORKDIR /app
RUN npm ci --omit=dev

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=4000

# A container reads its env only at start, and Cloudflare only restarts it when the
# image changes. Bump this after changing a secret so the new value takes effect.
ARG CONFIG_REVISION=crons-on-20261219
ENV CONFIG_REVISION=${CONFIG_REVISION}

COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./

EXPOSE 4000
USER node
CMD ["node", "dist/main.js"]
