#!/bin/sh
# Start/reuse, never restart an attached user's shared service.
set -eu
project=${1:-/workspaces/wow-voiceover}
cd "$project"
if [ "$(id -u)" -eq 0 ]; then
  printf '%s\n' 'OpenCode: Den gemeinsamen Dienst als Dev-Container-Benutzer starten, nicht als root.' >&2
  exit 1
fi
if ! command -v opencode > /dev/null 2>&1; then
  printf '%s\n' 'OpenCode: CLI fehlt; der gemeinsame Dienst wurde nicht gestartet.' >&2
  exit 1
fi
umask 077
lockdir=${XDG_RUNTIME_DIR:-/tmp}/opencode-project-start-$(id -u)
if ! mkdir -m 700 -- "$lockdir" 2> /dev/null && {
  [ ! -d "$lockdir" ] || [ -L "$lockdir" ] || [ ! -O "$lockdir" ]
}; then
  printf '%s\n' 'OpenCode: Das private Verzeichnis für die Startsperre ist nicht verfügbar.' >&2
  exit 1
fi
exec 9> "$lockdir/start.lock"
flock --exclusive --wait 30 9

# VS Code seeds remote settings only once per home volume.
node /usr/local/lib/project-opencode/configure-openchamber.mjs "${2:-}" \
  || printf '%s\n' 'OpenChamber: Remote-Einstellungen im Container prüfen.' >&2

# Keep both the service descriptor and the lock out of the background process.
if ! timeout 25s opencode service start 9>&- > /dev/null 2>&1; then
  printf '%s\n' 'OpenCode: Gemeinsamer Dienst konnte nicht starten. Im Container opencode service status prüfen.' >&2
  exit 1
fi
