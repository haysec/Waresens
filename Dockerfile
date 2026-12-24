FROM node:22-alpine AS frontend
WORKDIR /build
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim AS runtime
# Commit being deployed, shown to the SUPERADMIN (Coolify: enable "Include Source Commit in Build").
ARG SOURCE_COMMIT=
ENV SOURCE_COMMIT=${SOURCE_COMMIT}
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 SENSI_DATA_DIR=/data SENSI_UPLOAD_DIR=/data/uploads
WORKDIR /app
RUN groupadd --gid 10001 sensi && useradd --uid 10001 --gid sensi --create-home sensi && mkdir /data && chown sensi:sensi /data
COPY requirements-api.lock ./
RUN pip install --no-cache-dir -r requirements-api.lock
COPY api/ api/
COPY models/ models/
COPY utils/ utils/
COPY content/ content/
COPY assets/ assets/
COPY scripts/ scripts/
COPY --from=frontend /build/dist/ frontend/dist/
RUN printf '#!/bin/sh\nexec python -m api.cli "$@"\n' > /usr/local/bin/sensi && chmod +x /usr/local/bin/sensi && chmod +x scripts/entrypoint.sh
USER sensi
EXPOSE 8001
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=5 CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8001/api/native/health', timeout=4)"
ENTRYPOINT ["scripts/entrypoint.sh"]
CMD ["python", "-m", "api.serve"]


