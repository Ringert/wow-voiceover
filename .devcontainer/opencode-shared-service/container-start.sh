#!/bin/sh
# Docker entrypoint; VS Code also calls the same guarded start via postStartCommand.
project=/workspaces/wow-voiceover
starter=/usr/local/bin/project-opencode-service-start
if [ -d "$project" ]; then
  if [ "$(id -u)" -eq 0 ]; then
    runuser -u vscode -- "$starter" "$project" --container-start || :
  else
    "$starter" "$project" --container-start || :
  fi
fi
exec "$@"
