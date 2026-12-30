FROM node:22-alpine

ENV NODE_ENV=production

WORKDIR /app

COPY package.json ./
COPY src ./src
COPY public ./public
COPY scripts ./scripts

USER node

EXPOSE 8787

CMD ["node", "src/server.js"]
