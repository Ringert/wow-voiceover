#!/bin/sh
set -eu

# The Python base supplies Node and npm via the runtime stage.
version=$(node -p "require('/opt/codex-runtime/package.json').dependencies['@opencode/client']")
cli=$(mktemp -d)
trap 'rm -rf "$cli"' EXIT
npm install --prefix "$cli" --no-audit --no-fund "@opencode/cli@${version}"
install -m 0755 "$cli/node_modules/.bin/opencode" /usr/local/bin/opencode
test "$(opencode --version)" = "opencode v${version}"

lib=/usr/local/lib/project-opencode
npm install --prefix "$lib" --no-save --no-package-lock --ignore-scripts \
  --no-audit --no-fund jsonc-parser@3.3.1
install -m 0644 configure-openchamber.mjs "$lib/"
install -m 0755 start-service.sh /usr/local/bin/project-opencode-service-start
install -m 0755 container-start.sh /usr/local/bin/project-opencode-container-start
