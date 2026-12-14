# One container that runs every Overleaf service, with its embedded
# databases, a prebuilt editor frontend and a portable TeX distribution.
# See Deploy.MD for running it on Google Cloud and backing up to Firebase.
#
#   docker build --platform linux/amd64 -t overleaf-agent .
#   docker run -p 3808:3808 -v overleaf-data:/data overleaf-agent

ARG NODE_VERSION=24

# ------------------------------------------------------------------ build
FROM node:${NODE_VERSION}-bookworm-slim AS build
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl perl xz-utils python3 make g++ git \
 && rm -rf /var/lib/apt/lists/*
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    CYPRESS_INSTALL_BINARY=0 \
    YARN_ENABLE_TELEMETRY=0
WORKDIR /app

# Dockerfile.dockerignore keeps local data, secrets and macOS builds out.
COPY . .
RUN corepack enable && corepack yarn install --immutable

# The editor frontend, built once with the configuration used locally, then
# compressed for the front server (tools/local/front.mjs).
RUN cd services/web \
 && NODE_ENV=development NODE_OPTIONS=--max-old-space-size=6144 \
      corepack yarn exec webpack --config webpack.config.dev.js \
 && test -f public/manifest.json \
 && find public -type f \( -name '*.js' -o -name '*.css' -o -name '*.json' \
      -o -name '*.svg' -o -name '*.map' -o -name '*.txt' \) \
      -size +1k -exec gzip -9 -k -f {} +

# Portable TinyTeX with latexmk, pdflatex and SyncTeX in /app/.overleaf-local.
RUN node tools/local/tex.mjs

# ---------------------------------------------------------------- runtime
FROM node:${NODE_VERSION}-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates perl fontconfig tini \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /data && chown node:node /data
WORKDIR /app
COPY --from=build --chown=node:node /app /app

# OVERLEAF_SITE_URL is the address people open, for example the Cloud Run
# URL or https://overleaf.example.com. Set OVERLEAF_SETUP_TOKEN so only you
# can create the first administrator. Backups: see Deploy.MD.
ENV NODE_ENV=development \
    OVERLEAF_PREBUILT_ASSETS=true \
    OVERLEAF_FRONT_HOST=0.0.0.0 \
    OVERLEAF_LOCAL_DATA=/data \
    HOME=/home/node \
    TMPDIR=/tmp
USER node
VOLUME /data
EXPOSE 3808
HEALTHCHECK --interval=30s --timeout=5s --start-period=180s \
  CMD node -e "fetch('http://127.0.0.1:3808/status').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# tini forwards SIGTERM to the launcher, which flushes edits, saves the
# databases and takes a final backup. Give it time: docker stop -t 120.
ENTRYPOINT ["tini", "--"]
CMD ["node", "tools/local/cli.mjs"]
