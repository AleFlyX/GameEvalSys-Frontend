FROM node:20-alpine

WORKDIR /app

ENV NODE_ENV=production

COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src
COPY .env.example ./.env.example

RUN mkdir -p uploads temp

EXPOSE 3001

CMD ["node", "src/index.js"]
