# OTA LOR CLINIC. Зависимостей npm нет: только Node 22 (встроенный node:sqlite).
FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json ./
COPY server ./server
COPY public ./public
COPY admin ./admin
COPY deploy/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh && mkdir -p /app/data /app/uploads
ENV NODE_ENV=production PORT=8000 HOST=0.0.0.0 DATA_DIR=/app/data UPLOAD_DIR=/app/uploads
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.js"]
