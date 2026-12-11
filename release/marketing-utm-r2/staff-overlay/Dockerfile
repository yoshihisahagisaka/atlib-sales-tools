ARG BASE_IMAGE=asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools@sha256:a700eab0c0a2859ef7660e0eb1879b4cacb7b61973f3938e524e08e0e33fc936
FROM node:24-bookworm AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json ./
COPY src/ src/
RUN npm run build

FROM ${BASE_IMAGE} AS candidate
ARG SOURCE_REVISION
LABEL org.opencontainers.image.revision=$SOURCE_REVISION \
      com.atlib.overlay.base="sha256:a700eab0c0a2859ef7660e0eb1879b4cacb7b61973f3938e524e08e0e33fc936" \
      com.atlib.overlay.scope="marketing-utm-r2"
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
RUN node /tmp/marketing-utm-r2-verify.cjs /app && rm /tmp/marketing-utm-r2-verify.cjs
USER nonroot

