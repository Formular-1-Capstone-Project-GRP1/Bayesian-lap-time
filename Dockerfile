# F1 Race Intelligence: builds the React frontend, then serves it with the FastAPI backend.
# Works on Hugging Face Spaces (port 7860, user id 1000) and any Docker host that sets PORT.

FROM node:22-slim AS frontend
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim
# LightGBM needs the OpenMP runtime.
RUN apt-get update \
    && apt-get install -y --no-install-recommends libgomp1 \
    && rm -rf /var/lib/apt/lists/*
RUN useradd --create-home --uid 1000 user
WORKDIR /app
COPY backend/requirements.txt backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt
COPY --chown=user backend/ backend/
COPY --from=frontend --chown=user /web/dist frontend/dist
USER user
# MALLOC_ARENA_MAX limits glibc per-thread memory pools; FastAPI runs requests on
# many threads, and without it memory fragments well past the 512 MB free plan.
ENV PORT=7860 PYTHONUNBUFFERED=1 MALLOC_ARENA_MAX=2
EXPOSE 7860
CMD ["sh", "-c", "uvicorn backend.app.main:app --host 0.0.0.0 --port ${PORT}"]
