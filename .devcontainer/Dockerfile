FROM node:24.13.0-bookworm-slim@sha256:4660b1ca8b28d6d1906fd644abe34b2ed81d15434d26d845ef0aced307cf4b6f AS runtime-tools
WORKDIR /opt/codex-runtime
COPY tools/runtime/package.json tools/runtime/package-lock.json ./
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

# Shared Node runtime for OpenCode, Penpot and the GitHub App.
COPY --from=runtime-tools /usr/local/bin/node /opt/codex-runtime/node-runtime/bin/node
COPY --from=runtime-tools /usr/local/lib/node_modules/npm /opt/codex-runtime/node-runtime/lib/node_modules/npm
COPY --from=runtime-tools /opt/codex-runtime/ /opt/codex-runtime/
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /opt/codex-runtime/node-runtime/bin/npm
ENV PATH="/opt/codex-runtime/node-runtime/bin:${PATH}"

# Keep the host's GitHub CLI accounts out of project commands. The App
# wrapper passes one short-lived token to the packaged CLI per invocation.
RUN install -d -m 0755 /etc/ralph-gh \
    && printf '%s\n' '#!/bin/sh' 'case "$1" in --version|version) exec /usr/bin/gh --version ;; esac' \
       'exec /opt/codex-runtime/node-runtime/bin/node /workspaces/wow-voiceover/tools/ralph/github-cli.mjs "$@"' > /usr/local/bin/gh \
    && chmod 0755 /usr/local/bin/gh
