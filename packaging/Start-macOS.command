#!/bin/sh
unset NODE_OPTIONS NODE_PATH
cd -P "$(/usr/bin/dirname "$0")" || exit 1
if [ ! -x ./runtime/node ] || [ ! -f ./app/server.mjs ]; then
  echo "请使用系统归档实用工具解压完整的 Orbit 安装包，并确认运行权限。" >&2
  exit 1
fi
exec ./runtime/node ./app/server.mjs "$@"
