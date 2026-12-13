# Prepare return links from the actual serving image, not divergent Git HTML.
FROM asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools@sha256:ab2238ae189b0f8691103ddb0254e593504e1b81635cfbaabb7030d1b6a0527b AS prepare
USER root
COPY release/sales-tools-link-portal/patch-base-html.cjs /tmp/portal-patch.cjs
RUN node /tmp/portal-patch.cjs --write

# Start again from the same immutable image: no patch script in runtime.
FROM asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools@sha256:ab2238ae189b0f8691103ddb0254e593504e1b81635cfbaabb7030d1b6a0527b AS runtime
ARG SOURCE_REVISION
LABEL org.opencontainers.image.revision=$SOURCE_REVISION \
      com.atlib.overlay.base="asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools@sha256:ab2238ae189b0f8691103ddb0254e593504e1b81635cfbaabb7030d1b6a0527b" \
      com.atlib.overlay.scope="sales-tools-link-portal-production-html-only"
COPY --from=prepare /app/public/admin/business-web-consultation-leads.html /app/public/admin/business-web-consultation-leads.html
COPY --from=prepare /app/public/admin/estimates.html /app/public/admin/estimates.html
COPY --from=prepare /app/public/admin/free-diagnosis-v1.html /app/public/admin/free-diagnosis-v1.html
COPY --from=prepare /app/public/admin/free-hearing-assessment.html /app/public/admin/free-hearing-assessment.html
COPY --from=prepare /app/public/admin/infravision-partner-leads.html /app/public/admin/infravision-partner-leads.html
COPY --from=prepare /app/public/admin/isms-diagnostic.html /app/public/admin/isms-diagnostic.html
COPY --from=prepare /app/public/admin/it-management-diagnosis.html /app/public/admin/it-management-diagnosis.html
COPY --from=prepare /app/public/admin/kaizen-assessment.html /app/public/admin/kaizen-assessment.html
COPY --from=prepare /app/public/admin/kaizen-diagnostic.html /app/public/admin/kaizen-diagnostic.html
COPY --from=prepare /app/public/admin/market-rates.html /app/public/admin/market-rates.html
COPY --from=prepare /app/public/admin/marketing-initiatives.html /app/public/admin/marketing-initiatives.html
COPY --from=prepare /app/public/admin/web-development-partner-leads.html /app/public/admin/web-development-partner-leads.html
COPY --from=prepare /app/public/admin/web-security-check.html /app/public/admin/web-security-check.html
COPY public/admin/index.html /app/public/admin/index.html
