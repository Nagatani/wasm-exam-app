# The HTTPS proxy of docker-compose.lan.yml: Caddy, and openssl to create the
# CA on the first start (entrypoint.sh).
FROM caddy:2.11.9-alpine
RUN apk add --no-cache openssl
COPY Caddyfile /etc/caddy/Caddyfile
COPY index.html /etc/caddy/index.html
COPY entrypoint.sh /entrypoint.sh
CMD ["sh", "/entrypoint.sh"]
