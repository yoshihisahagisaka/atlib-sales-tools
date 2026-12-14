# Reuse the accepted production image; change only four HTML files.
FROM asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools@sha256:2f42517de077746e1c39d218c692b0ff90c41b3f3ce7847f638f714a4133dab0 AS prepare
USER root
COPY release/sales-tools-link-portal-legacy-link-removal/apply-labels.cjs /tmp/portal-labels.cjs
RUN node /tmp/portal-labels.cjs

FROM asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools@sha256:2f42517de077746e1c39d218c692b0ff90c41b3f3ce7847f638f714a4133dab0
ARG SOURCE_REVISION
LABEL org.opencontainers.image.revision=$SOURCE_REVISION
COPY --from=prepare /app/public/admin/index.html /app/public/admin/index.html
COPY --from=prepare /app/public/admin/secumie-general-leads.html /app/public/admin/secumie-general-leads.html
COPY --from=prepare /app/public/admin/business-web-consultation-leads.html /app/public/admin/business-web-consultation-leads.html
COPY --from=prepare /app/public/admin/free-diagnosis-v1.html /app/public/admin/free-diagnosis-v1.html
