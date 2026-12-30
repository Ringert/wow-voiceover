#!/bin/sh
# A setup failure is visible but does not stop the dev container itself.
set -eu
project=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
node_command=/opt/codex-runtime/node-runtime/bin/node
if [ ! -x "$node_command" ]; then node_command=node; fi
exec "$node_command" "$project/tools/ralph/bootstrap-app.mjs" "$project"
