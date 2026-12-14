#!/bin/sh
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo 'Orbit requires Node.js 22.12 or later. See README.md.'
  exit 1
fi
exec node server.mjs
