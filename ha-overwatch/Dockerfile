ARG BUILD_FROM
FROM $BUILD_FROM

# Install Node.js (LTS). Without icu-data-full it only knows US and UK English, so
# dates in reports and messages would ignore Home Assistant's language and country.
RUN apk add --no-cache nodejs npm icu-data-full
# djpeg and cjpeg make smaller copies of pictures for long reports. Without them the originals are used.
RUN apk add --no-cache libjpeg-turbo-utils || echo "No djpeg: report pictures keep their size"

# Server dependencies (the ws WebSocket client) are installed outside /app so
# they are never served as static files. NODE_PATH lets server.js find them.
WORKDIR /opt/ha-overwatch
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
ENV NODE_PATH=/opt/ha-overwatch/node_modules

# The ha_overwatch HA integration (Python). Kept outside /app so it is never
# served; server.js copies it into /config/custom_components on start.
COPY integration/ /opt/ha-overwatch/integration/
ENV OW_INTEGRATION_DIR=/opt/ha-overwatch/integration/ha_overwatch

# App lives at /app (static files, never changes between runs)
WORKDIR /app
COPY overwatch/ /app/

# Copy the startup script and make it the s6 service entrypoint
COPY run.sh /etc/services.d/ha-overwatch/run
RUN chmod +x /etc/services.d/ha-overwatch/run

# Store default config files separately so run.sh can seed DATA_DIR on first boot
RUN mkdir -p /app/defaults/config/zones
COPY overwatch/config/ui.yaml          /app/defaults/config/ui.yaml
COPY overwatch/config/zones/index.json /app/defaults/config/zones/index.json

EXPOSE 8099
