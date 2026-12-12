ARG BASE_IMAGE=asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools@sha256:8b265047f03b46c809278a7784ef68a3214c4b87183bc60a0eba0a3858fa067b
FROM node:24-bookworm AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json ./
COPY src/ src/
RUN npm run build

FROM asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools@sha256:8b265047f03b46c809278a7784ef68a3214c4b87183bc60a0eba0a3858fa067b AS candidate
ARG SOURCE_REVISION
LABEL org.opencontainers.image.revision=$SOURCE_REVISION \
      com.atlib.overlay.base="asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools@sha256:8b265047f03b46c809278a7784ef68a3214c4b87183bc60a0eba0a3858fa067b" \
      com.atlib.overlay.scope="marketing-utm-r4-debian13"
COPY --from=build /src/dist/config.js /app/dist/config.js
COPY --from=build /src/dist/middleware/diagnosisLogging.js /app/dist/middleware/diagnosisLogging.js
COPY --from=build /src/dist/routes/adminMarketingInitiative.js /app/dist/routes/adminMarketingInitiative.js
COPY --from=build /src/dist/routes/adminBusinessKaizenAnonymousKpi.js /app/dist/routes/adminBusinessKaizenAnonymousKpi.js
COPY --from=build /src/dist/routes/businessKaizenAnonymousEvents.js /app/dist/routes/businessKaizenAnonymousEvents.js
COPY --from=build /src/dist/services/businessKaizenAnonymousKpiService.js /app/dist/services/businessKaizenAnonymousKpiService.js
COPY --from=build /src/dist/services/hardenedPdfRenderer.js /app/dist/services/hardenedPdfRenderer.js
COPY --from=build /src/dist/services/wscHtmlService.js /app/dist/services/wscHtmlService.js
COPY --from=build /src/dist/services/wscSalesService.js /app/dist/services/wscSalesService.js
COPY --from=build /src/dist/services/freeDiagnosisDesignV2ReportPdf.js /app/dist/services/freeDiagnosisDesignV2ReportPdf.js
COPY --from=build /src/dist/domain/marketingUtmFilter.js /app/dist/domain/marketingUtmFilter.js
COPY --from=build /src/dist/routes/adminBusinessWebConsultationLead.js /app/dist/routes/adminBusinessWebConsultationLead.js
COPY --from=build /src/dist/routes/adminSecumieGeneral.js /app/dist/routes/adminSecumieGeneral.js
COPY --from=build /src/dist/runtime/secumieGeneralRuntime.js /app/dist/runtime/secumieGeneralRuntime.js
COPY --from=build /src/dist/server.js /app/dist/server.js
COPY --from=build /src/dist/services/businessWebConsultationLeadRepo.js /app/dist/services/businessWebConsultationLeadRepo.js
COPY --from=build /src/dist/services/marketingInitiativeRepo.js /app/dist/services/marketingInitiativeRepo.js
COPY --from=build /src/dist/services/secumieGeneralAdminRepo.js /app/dist/services/secumieGeneralAdminRepo.js
COPY --from=build /src/dist/services/secumieGeneralLeadRepo.js /app/dist/services/secumieGeneralLeadRepo.js
COPY public/admin/business-web-consultation-leads.html /app/public/admin/business-web-consultation-leads.html
COPY public/admin/marketing-initiatives.html /app/public/admin/marketing-initiatives.html
COPY public/admin/secumie-general-leads.html /app/public/admin/secumie-general-leads.html
COPY public/admin/secumie-general-leads.js /app/public/admin/secumie-general-leads.js
COPY release/marketing-utm-r2/staff-overlay/verify-runtime.cjs /tmp/marketing-utm-r2-verify.cjs
USER root
# Fail closed before modifying packages; Debian 13 stable fixed GLib only.
RUN node /tmp/marketing-utm-r2-verify.cjs /app --os-only
RUN apt-get update \
    && apt-get -s purge xvfb xserver-common > /tmp/xvfb-purge-plan \
    && grep -Eq '^(Remv|Purg) xvfb ' /tmp/xvfb-purge-plan \
    && grep -Eq '^(Remv|Purg) xserver-common ' /tmp/xvfb-purge-plan \
    && ! grep -Eq '^(Remv|Purg) (nodejs|fonts-noto-cjk|fontconfig|libexpat1|libpango-1.0-0|libpangocairo-1.0-0) ' /tmp/xvfb-purge-plan \
    && apt-get purge -y xvfb xserver-common \
    && apt-get -s autoremove --purge > /tmp/xvfb-autoremove-plan \
    && ! grep -Eq '^(Remv|Purg) (nodejs|fonts-noto-cjk|fontconfig|libexpat1|libpango-1.0-0|libpangocairo-1.0-0) ' /tmp/xvfb-autoremove-plan \
    && apt-get autoremove -y --purge \
    && rm -rf /var/lib/apt/lists/* /tmp/xvfb-purge-plan /tmp/xvfb-autoremove-plan \
    && ! command -v Xvfb
USER node
RUN test "$(id -u)" != 0 && node /tmp/marketing-utm-r2-verify.cjs /app
USER root
RUN rm /tmp/marketing-utm-r2-verify.cjs
USER node

