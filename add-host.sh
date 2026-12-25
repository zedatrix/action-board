#!/usr/bin/env bash
# Adds 127.0.0.1 grok.board to /etc/hosts once, then flushes the DNS cache. Prompts for your password once.
set -euo pipefail
grep -q 'grok.board' /etc/hosts || echo '127.0.0.1 grok.board' | sudo tee -a /etc/hosts >/dev/null
sudo dscacheutil -flushcache
sudo killall -HUP mDNSResponder
echo "Done. Open http://grok.board:8085"
