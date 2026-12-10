# PayeeSure demo image: Next.js web app + seeding script (contracts ship as pre-built ABI+bytecode
# in agent/abi, so no Foundry toolchain is needed here). Build context: the repository root.
FROM node:22-slim
WORKDIR /app
COPY agent/package.json agent/package-lock.json agent/
RUN cd agent && npm ci --no-audit --no-fund
COPY web/package.json web/package-lock.json web/
RUN cd web && npm ci --no-audit --no-fund
COPY agent agent
COPY web web
COPY docker/entrypoint.sh /app/entrypoint.sh
WORKDIR /app/web
RUN npm run build
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
EXPOSE 3000
ENTRYPOINT ["sh", "/app/entrypoint.sh"]
