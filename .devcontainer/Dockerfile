FROM node:24.13.0-bookworm-slim@sha256:4660b1ca8b28d6d1906fd644abe34b2ed81d15434d26d845ef0aced307cf4b6f AS penpot-tools
WORKDIR /opt/penpot
COPY tools/penpot/package.json tools/penpot/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM mcr.microsoft.com/devcontainers/python:1-3.10-bookworm

ENV VIRTUAL_ENV=/opt/venv \
    PATH=/opt/venv/bin:${PATH} \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PLAYWRIGHT_BROWSERS_PATH=/opt/playwright

# The base image includes a Yarn feed, unused by this Python project, whose
# signing key can expire independently of Debian's package sources.
RUN rm -f /etc/apt/sources.list.d/yarn.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends \
       build-essential ffmpeg default-mysql-client \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt /tmp/wow-voiceover-requirements.txt
RUN python -m venv /opt/venv \
    && /opt/venv/bin/python -m pip install --no-cache-dir -r /tmp/wow-voiceover-requirements.txt \
    && /opt/venv/bin/python -m pip check \
    && /opt/venv/bin/python -m playwright install --with-deps chromium \
    && chmod -R a+rX /opt/playwright \
    && chown -R vscode:vscode /opt/venv \
    && rm -rf /var/lib/apt/lists/* /tmp/wow-voiceover-requirements.txt

# Keep tooling and workspace trust independent of the persistent user home.
RUN apt-get update \
    && apt-get install -y --no-install-recommends gh \
    && rm -rf /var/lib/apt/lists/* \
    && git config --system --add safe.directory /workspaces/wow-voiceover \
    && mkdir -p /home/vscode/.codex /home/vscode/.config/gh \
       /home/vscode/.vscode-server/extensions /home/vscode/.vscode-server/data \
    && chown -R vscode:vscode /home/vscode/.codex /home/vscode/.config \
       /home/vscode/.vscode-server

# Isolated Node runtime for the local OpenCode MCP adapter and gallery checker.
COPY --from=penpot-tools /usr/local/bin/node /opt/penpot/bin/node
COPY --from=penpot-tools /usr/local/lib/node_modules/npm /opt/penpot/lib/node_modules/npm
COPY --from=penpot-tools /opt/penpot/ /opt/penpot/
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /opt/penpot/bin/npm
ENV PATH="/opt/penpot/bin:${PATH}"
