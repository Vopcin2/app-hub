FROM node:22-alpine

WORKDIR /app

COPY package.json server.js ./
COPY public ./public
COPY apps.json ./apps.json

ENV HOST=0.0.0.0
ENV PORT=8088
ENV DATA_FILE=/data/apps.json

EXPOSE 8088

CMD ["sh", "-c", "mkdir -p /data && [ -f /data/apps.json ] || cp /app/apps.json /data/apps.json; exec node server.js"]
