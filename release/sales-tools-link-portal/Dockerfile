# Static HTML-only overlay. Inherit runtime configuration and installed packages.
FROM asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools@sha256:ab2238ae189b0f8691103ddb0254e593504e1b81635cfbaabb7030d1b6a0527b
ARG SOURCE_REVISION
LABEL org.opencontainers.image.revision=$SOURCE_REVISION \
      com.atlib.overlay.base="asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools@sha256:ab2238ae189b0f8691103ddb0254e593504e1b81635cfbaabb7030d1b6a0527b" \
      com.atlib.overlay.scope="sales-tools-link-portal-html-only"
COPY public/admin/business-web-consultation-leads.html /app/public/admin/business-web-consultation-leads.html
COPY public/admin/estimates.html /app/public/admin/estimates.html
COPY public/admin/free-diagnosis-v1.html /app/public/admin/free-diagnosis-v1.html
COPY public/admin/free-hearing-assessment.html /app/public/admin/free-hearing-assessment.html
COPY public/admin/index.html /app/public/admin/index.html
COPY public/admin/infravision-partner-leads.html /app/public/admin/infravision-partner-leads.html
COPY public/admin/isms-diagnostic.html /app/public/admin/isms-diagnostic.html
COPY public/admin/it-management-diagnosis.html /app/public/admin/it-management-diagnosis.html
COPY public/admin/kaizen-assessment.html /app/public/admin/kaizen-assessment.html
COPY public/admin/kaizen-diagnostic.html /app/public/admin/kaizen-diagnostic.html
COPY public/admin/market-rates.html /app/public/admin/market-rates.html
COPY public/admin/marketing-initiatives.html /app/public/admin/marketing-initiatives.html
COPY public/admin/web-development-partner-leads.html /app/public/admin/web-development-partner-leads.html
COPY public/admin/web-security-check.html /app/public/admin/web-security-check.html
