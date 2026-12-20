# PR #172 successful presentation-only overlay pattern; exactly one runtime HTML file.
FROM asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools@sha256:aaa30a02f1c2bc9aec104b71051de7ab4994a8e6371c0cd09fbccc7b717e038a AS prepare
USER root
COPY release/sales-tools-secure-guard-link/apply-link.cjs /tmp/portal-link.cjs
RUN node /tmp/portal-link.cjs --check
RUN node /tmp/portal-link.cjs --write

FROM asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools@sha256:aaa30a02f1c2bc9aec104b71051de7ab4994a8e6371c0cd09fbccc7b717e038a AS runtime
ARG SOURCE_REVISION
LABEL org.opencontainers.image.revision=$SOURCE_REVISION
COPY --from=prepare /app/public/admin/index.html /app/public/admin/index.html
