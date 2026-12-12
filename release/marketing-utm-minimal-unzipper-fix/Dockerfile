# One package delta on the already accepted UTM application candidate.
FROM node:24-trixie-slim@sha256:dba4ec110a0d6a2f5c030319586a231e634325e344b80577e25f9cbf303aa6f7 AS deps
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && node -e 'require("node:assert/strict").equal(require("unzipper/package.json").version,"0.12.5")'

FROM asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools@sha256:3a89c20205c0258356cbeb7d5a6a81a42454768e292f075dca1265128f5fa882
ARG SOURCE_REVISION
LABEL org.opencontainers.image.revision=$SOURCE_REVISION com.atlib.overlay.scope="unzipper-0.12.5-only"
USER root
RUN node -e 'require("node:assert/strict").equal(require("/app/node_modules/unzipper/package.json").version,"0.12.4")' && rm -rf /app/node_modules/unzipper
COPY --from=deps /src/node_modules/unzipper /app/node_modules/unzipper
COPY release/marketing-utm-minimal-unzipper-fix/verify.cjs /tmp/utm-unzipper-verify.cjs
COPY package-lock.json /tmp/utm-unzipper-lock.json
USER node
RUN node /tmp/utm-unzipper-verify.cjs
USER root
RUN rm /tmp/utm-unzipper-verify.cjs /tmp/utm-unzipper-lock.json
USER node
