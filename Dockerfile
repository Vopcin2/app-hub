FROM node:22-alpine

WORKDIR /app

COPY package.json server.js ./
COPY public ./public
COPY apps.json ./apps.json

ENV HOST=0.0.0.0
ENV PORT=8088
ENV DATA_FILE=/data/apps.json

EXPOSE 8088

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 CMD wget -qO- http://127.0.0.1:8088/health || exit 1

CMD ["sh", "-c", "mkdir -p /data && [ -f /data/apps.json ] || cp /app/apps.json /data/apps.json; exec node server.js"]
