FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
COPY --from=build /app/.output ./.output
COPY --from=build /app/node_modules/postgres ./node_modules/postgres
COPY --from=build /app/node_modules/@ip-location-db/dbip-country-mmdb ./node_modules/@ip-location-db/dbip-country-mmdb
COPY --from=build /app/node_modules/@ip-location-db/dbip-city-mmdb ./node_modules/@ip-location-db/dbip-city-mmdb
COPY scripts ./scripts
COPY db ./db
RUN mkdir -p /var/lib/kognal/replays && chown node:node /var/lib/kognal/replays
USER node
EXPOSE 3000
CMD ["node", ".output/server/index.mjs"]
