#!/bin/bash
# Double-click to start the local demo of IAS Florida (both apps + database).
# First time on a Mac: if macOS says the file is from an unidentified developer,
# right-click it, choose "Open", then "Open" again. Keep this window open; Ctrl+C stops the apps.
cd "$(dirname "$0")" || exit 1
exec bash scripts/start-demo.sh
