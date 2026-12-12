FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build
RUN npm prune --omit=dev

FROM node:24-bookworm-slim
ENV NODE_ENV=production PORT=3000 PLAN_STORE_PATH=/var/lib/wandora/plans.sqlite
WORKDIR /app
COPY --from=build /app/.next ./.next
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/public ./public
COPY --from=build /app/data ./data
COPY --from=build /app/certs ./certs
COPY --from=build /app/package.json ./package.json
RUN mkdir -p /var/lib/wandora && chown -R node:node /var/lib/wandora /app/.next
USER node
EXPOSE 3000
CMD ["npm","start"]
