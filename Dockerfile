# syntax=docker/dockerfile:1.7

########## runtime ##########
FROM node:22-bookworm-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production

# ca-certificates is needed for any outbound HTTPS; nothing else needs the full apt cache.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --create-home --uid 10001 --shell /usr/sbin/nologin nodeapp

COPY --chown=nodeapp:nodeapp book-table.mjs ./

USER nodeapp

# ENTRYPOINT (not CMD) so the script can be invoked with args:
#   docker run --rm rsl3-book-table --some-flag
ENTRYPOINT ["node", "book-table.mjs"]