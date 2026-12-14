FROM asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools@sha256:2f42517de077746e1c39d218c692b0ff90c41b3f3ce7847f638f714a4133dab0
ARG SOURCE_REVISION
LABEL org.opencontainers.image.revision=$SOURCE_REVISION
COPY public/admin/index.html /app/public/admin/index.html
