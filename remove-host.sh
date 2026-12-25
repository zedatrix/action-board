#!/usr/bin/env bash
# Removes the exact 127.0.0.1 grok.board line from /etc/hosts, then flushes the DNS cache. Prompts for your password once.
set -euo pipefail
sudo sed -i '' '/^127\.0\.0\.1[[:space:]]\{1,\}grok\.board$/d' /etc/hosts
sudo dscacheutil -flushcache
sudo killall -HUP mDNSResponder
echo "Done. grok.board is no longer in /etc/hosts."
