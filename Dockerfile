# AgentWebUI: model chat, workspace files and voice. No agents, no Node.js, no Git.
# Build this checkout with: docker build -t agentwebui:local .
FROM python:3.12-slim

RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

RUN useradd --create-home --uid 1000 agentwebui && mkdir -p /data /work && chown agentwebui /data /work
WORKDIR /app
COPY pyproject.toml README.md ./
COPY agentwebui ./agentwebui
RUN pip install --no-cache-dir .

USER agentwebui
# TRUST_PROXY stays off: with it on and no proxy in front, a client could claim any address and dodge the sign-in
# limit. docker-compose.yml turns it on for Caddy.
ENV HOST=0.0.0.0 PORT=3000 DATA_DIR=/data WORKSPACE_DIR=/work FILES_ROOTS=/work AWL_ENV_FILE=/app/.env
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD curl -fsS http://127.0.0.1:3000/api/health || exit 1
CMD ["agentwebui"]
