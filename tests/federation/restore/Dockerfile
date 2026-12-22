FROM node:24-trixie-slim AS runtime
WORKDIR /runtime
RUN npm install --no-audit --no-fund --ignore-scripts sharp@0.35.6

FROM trackarr-archive-lab:v3
RUN apt-get update && apt-get install -y --no-install-recommends redis-server && apt-get clean
COPY --from=runtime /usr/local/bin/node /usr/local/bin/node
COPY --from=runtime /runtime/node_modules/@img /native
COPY --from=trackarr-restore-tracker:lab /trackarr-tracker /usr/local/bin/trackarr-tracker
RUN node --version && redis-server --version
