FROM node:24-trixie-slim@sha256:dba4ec110a0d6a2f5c030319586a231e634325e344b80577e25f9cbf303aa6f7 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
# WSC is vendored unchanged from its completed main branch. It remains an
# ES module because the approved engine is shared verbatim; only the Sales
# Tools adapter is TypeScript.
RUN npm run build \
    && mkdir -p dist/wsc/vendor/tools \
    && cp -R src/wsc/vendor/tools/wsc-vs1 dist/wsc/vendor/tools/ \
    && cp -R src/wsc/vendor/tools/wsc-phase2a dist/wsc/vendor/tools/ \
    && cp -R src/wsc/vendor/tools/wsc-phase2b dist/wsc/vendor/tools/ \
    && cp -R src/wsc/vendor/tools/wsc-phase2c dist/wsc/vendor/tools/

FROM node:24-trixie-slim@sha256:dba4ec110a0d6a2f5c030319586a231e634325e344b80577e25f9cbf303aa6f7 AS production-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Dedicated deploy job/CI step; never run migrations at service startup.
FROM node:24-trixie-slim@sha256:dba4ec110a0d6a2f5c030319586a231e634325e344b80577e25f9cbf303aa6f7 AS migration-prep
WORKDIR /app
ARG SOURCE_REVISION
LABEL org.opencontainers.image.revision=$SOURCE_REVISION
ENV NODE_ENV=production
COPY --from=production-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY migrations/*.sql ./migrations/

FROM gcr.io/distroless/nodejs24-debian13:nonroot@sha256:5fdb66b60fd1637afb585b529db7d4a3c58df77d6deecae93e6fb918844497fe AS migration
WORKDIR /app
ARG SOURCE_REVISION
LABEL org.opencontainers.image.revision=$SOURCE_REVISION
ENV NODE_ENV=production
COPY --from=migration-prep --chown=65532:65532 /app/node_modules ./node_modules
COPY --from=migration-prep --chown=65532:65532 /app/dist ./dist
COPY --from=migration-prep --chown=65532:65532 /app/migrations ./migrations
USER 65532:65532
ENTRYPOINT ["/nodejs/bin/node"]
CMD ["dist/db/migrateCli.js"]

FROM node:24-trixie-slim@sha256:dba4ec110a0d6a2f5c030319586a231e634325e344b80577e25f9cbf303aa6f7 AS runtime
WORKDIR /app
ARG SOURCE_REVISION
LABEL org.opencontainers.image.revision=$SOURCE_REVISION
ENV NODE_ENV=production
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
COPY --from=production-deps /app/node_modules ./node_modules
RUN mkdir -p /ms-playwright \
    && apt-get update \
    && apt-get install -y --no-install-recommends fonts-noto-cjk fontconfig \
    && rm -rf /var/lib/apt/lists/* \
    && node ./node_modules/playwright/cli.js install --with-deps --only-shell chromium \
    && apt-get -s purge xvfb xserver-common > /tmp/xvfb-purge-plan \
    && cat /tmp/xvfb-purge-plan \
    && grep -Eq '^(Remv|Purg) xvfb ' /tmp/xvfb-purge-plan \
    && grep -Eq '^(Remv|Purg) xserver-common ' /tmp/xvfb-purge-plan \
    && ! grep -Eq '^(Remv|Purg) (nodejs|fonts-noto-cjk|fontconfig|libexpat1|libpango-1.0-0|libpangocairo-1.0-0) ' /tmp/xvfb-purge-plan \
    && apt-get purge -y xvfb xserver-common \
    && apt-get -s autoremove --purge > /tmp/xvfb-autoremove-plan \
    && cat /tmp/xvfb-autoremove-plan \
    && ! grep -Eq '^(Remv|Purg) (nodejs|fonts-noto-cjk|fontconfig|libexpat1|libpango-1.0-0|libpangocairo-1.0-0) ' /tmp/xvfb-autoremove-plan \
    && apt-get autoremove -y --purge \
    && rm -f /tmp/xvfb-purge-plan /tmp/xvfb-autoremove-plan \
    && test ! -x /usr/bin/Xvfb \
    && fc-cache -f \
    && chmod -R a+rX /ms-playwright
RUN apt-get update \
    && apt-get upgrade -y --no-install-recommends \
    && rm -rf /var/lib/apt/lists/*
RUN rm -rf /usr/local/lib/node_modules/npm \
    && rm -f /usr/local/bin/npm /usr/local/bin/npx \
    && test ! -e /usr/local/lib/node_modules/npm \
    && ! command -v npm \
    && ! command -v npx
COPY --from=build /app/dist ./dist
COPY public ./public
USER node
EXPOSE 8080
CMD ["node", "dist/server.js"]
