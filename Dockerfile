FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json next-env.d.ts next.config.ts ./
COPY src ./src
COPY server ./server
COPY public ./public
ENV NEXT_TELEMETRY_DISABLED=1 NEXT_PUBLIC_RACE_SERVER=/ws
RUN npm run build
# Ship the relay and static assets without the Next.js build toolchain.
RUN ./node_modules/.bin/esbuild server/rooms.ts --bundle --platform=node --format=esm --target=node24 \
    --external:bufferutil --external:utf-8-validate \
    --banner:js="import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" \
    --outfile=rooms.mjs

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=80 STATIC_ROOT=/app/out
COPY --from=build /app/rooms.mjs ./
COPY --from=build /app/out ./out
USER node
EXPOSE 80
CMD ["node", "rooms.mjs"]
