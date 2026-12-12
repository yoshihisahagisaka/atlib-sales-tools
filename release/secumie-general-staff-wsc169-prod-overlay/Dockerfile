# Overlay only the four approved WSC files onto the current production runtime.
FROM asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools@sha256:8b265047f03b46c809278a7784ef68a3214c4b87183bc60a0eba0a3858fa067b AS changes
FROM asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools@sha256:a700eab0c0a2859ef7660e0eb1879b4cacb7b61973f3938e524e08e0e33fc936 AS verify

COPY verify.cjs /tmp/wsc169-prod-overlay-verify.cjs
USER node
RUN node /tmp/wsc169-prod-overlay-verify.cjs before

USER root
COPY --from=changes /app/public/admin/web-security-check.html /app/public/admin/web-security-check.html
COPY --from=changes /app/public/admin/web-security-check.js /app/public/admin/web-security-check.js
COPY --from=changes /app/public/css/style.css /app/public/css/style.css
COPY --from=changes /app/dist/routes/adminWebSecurityCheck.js /app/dist/routes/adminWebSecurityCheck.js

USER node
RUN node /tmp/wsc169-prod-overlay-verify.cjs after

FROM asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools@sha256:a700eab0c0a2859ef7660e0eb1879b4cacb7b61973f3938e524e08e0e33fc936 AS runtime
ARG SOURCE_REVISION
LABEL org.opencontainers.image.revision=$SOURCE_REVISION \
      com.atlib.overlay.base="sha256:a700eab0c0a2859ef7660e0eb1879b4cacb7b61973f3938e524e08e0e33fc936" \
      com.atlib.overlay.changes="sha256:8b265047f03b46c809278a7784ef68a3214c4b87183bc60a0eba0a3858fa067b" \
      com.atlib.overlay.scope="wsc169-approved-four-files"
COPY --from=verify /app/public/admin/web-security-check.html /app/public/admin/web-security-check.html
COPY --from=verify /app/public/admin/web-security-check.js /app/public/admin/web-security-check.js
COPY --from=verify /app/public/css/style.css /app/public/css/style.css
COPY --from=verify /app/dist/routes/adminWebSecurityCheck.js /app/dist/routes/adminWebSecurityCheck.js
USER node
RUN test "$(id -u)" != 0 \
 && sha256sum /app/public/admin/web-security-check.html | grep -q '^5aebfe95238d12c6df83e6980fc5ce1496f426ee3e57e6ef19832ea9a75ce307 ' \
 && sha256sum /app/public/admin/web-security-check.js | grep -q '^6ec0cd0447a4a012bacf53cee16204689e497e52f8f4596814d5484972004a54 ' \
 && sha256sum /app/public/css/style.css | grep -q '^853c768d845286d9e4ef3941fef06f5bf2ac06d0a37e95b886f0dd3dbbc8272c ' \
 && sha256sum /app/dist/routes/adminWebSecurityCheck.js | grep -q '^0e650e064795045e8d67a45a9f1ba2ceea2b8167bcf5235656a1dac9ed495354 ' \
 && node --check /app/dist/routes/adminWebSecurityCheck.js \
 && node --check /app/public/admin/web-security-check.js \
 && echo WSC169_PROD_BASE_FOUR_FILE_OVERLAY=PASS
