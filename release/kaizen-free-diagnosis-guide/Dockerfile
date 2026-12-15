# Same immutable serving base in both stages. Supply the verified amd64 digest.
ARG BASE_IMAGE
FROM ${BASE_IMAGE} AS patcher
USER root
COPY release/kaizen-free-diagnosis-guide/patch.cjs /tmp/kaizen-patch.cjs
RUN node /tmp/kaizen-patch.cjs
COPY public/it-management-kaizen/free-diagnosis/index.html public/it-management-kaizen/free-diagnosis/app.js public/it-management-kaizen/free-diagnosis/guide.css public/it-management-kaizen/free-diagnosis/it-management-kaizen-logo-v1.png /overlay-out/guide/
RUN chmod 0644 /overlay-out/guide/* && node --check /overlay-out/guide/app.js

FROM ${BASE_IMAGE}
ARG BASE_IMAGE
ARG SOURCE_REVISION
LABEL org.opencontainers.image.revision=$SOURCE_REVISION com.atlib.overlay.base=$BASE_IMAGE
COPY --from=patcher /overlay-out/server.js /app/dist/server.js
COPY --from=patcher /overlay-out/guide/index.html /overlay-out/guide/app.js /overlay-out/guide/guide.css /overlay-out/guide/it-management-kaizen-logo-v1.png /app/public/it-management-kaizen/free-diagnosis/
RUN node --check /app/dist/server.js && node --check /app/public/it-management-kaizen/free-diagnosis/app.js && node -e 'const fs=require("node:fs"); for(const file of ["index.html","app.js","guide.css","it-management-kaizen-logo-v1.png"]) fs.accessSync("/app/public/it-management-kaizen/free-diagnosis/"+file,fs.constants.R_OK);'
