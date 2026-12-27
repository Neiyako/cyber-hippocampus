#!/usr/bin/env bash
# 赛博海马体 · 一键安装（零依赖，仅需 Node.js >= 18）
# 用法：./install.sh [--no-agents] [--profile <name>] [--hub <dir>]
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HUB="${HIPPO_HOME:-$HOME/.hippo}"
PROFILE="default"
WITH_AGENTS=1

while [ $# -gt 0 ]; do
  case "$1" in
    --no-agents) WITH_AGENTS=0 ;;
    --profile) PROFILE="${2:?--profile 需要名称}"; shift ;;
    --hub) HUB="${2:?--hub 需要路径}"; shift ;;
    -h|--help) sed -n '2,3p' "$0"; exit 0 ;;
    *) echo "未知参数：$1" >&2; exit 2 ;;
  esac
  shift
done

if ! command -v node >/dev/null 2>&1; then
  echo "错误：未找到 node。请先安装 Node.js >= 18。" >&2
  exit 1
fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 18 ]; then
  echo "错误：需要 Node.js >= 18，当前 $(node -v)。" >&2
  exit 1
fi

mkdir -p "$HUB"
HUB="$(cd "$HUB" && pwd)"
chmod 700 "$HUB"
if [ "$REPO" != "$HUB" ]; then
  for dir in bin templates protocols docs skills; do
    rm -rf "${HUB:?}/$dir.new"
    cp -R "$REPO/$dir" "$HUB/$dir.new"
    rm -rf "${HUB:?}/$dir"
    mv "$HUB/$dir.new" "$HUB/$dir"
  done
  mkdir -p "$HUB/governance"
  for dir in rules policies; do
    rm -rf "${HUB:?}/governance/$dir.new"
    cp -R "$REPO/governance/$dir" "$HUB/governance/$dir.new"
    rm -rf "${HUB:?}/governance/$dir"
    mv "$HUB/governance/$dir.new" "$HUB/governance/$dir"
  done
  for file in AGENTS.md CLAUDE.md README.md SECURITY.md LICENSE package.json install.sh; do
    [ -f "$REPO/$file" ] && cp "$REPO/$file" "$HUB/$file"
  done
  # 首次安装才放模板；已有记忆/笔记不覆盖
  [ -d "$HUB/memory" ] || cp -R "$REPO/memory" "$HUB/memory"
  [ -d "$HUB/eval" ] || cp -R "$REPO/eval" "$HUB/eval"
fi
chmod +x "$HUB"/bin/*.mjs

BIN_DIR="${HOME}/.local/bin"
mkdir -p "$BIN_DIR"
ln -sf "$HUB/bin/hippo.mjs" "$BIN_DIR/hippo"
ln -sf "$HUB/bin/hippo-notes.mjs" "$BIN_DIR/hippo-notes"
ln -sf "$HUB/bin/hippo-skills.mjs" "$BIN_DIR/hippo-skills"

node "$HUB/bin/hippo.mjs" --profile "$PROFILE" init
if [ "$WITH_AGENTS" -eq 1 ]; then
  (cd "$HUB" && node "$HUB/bin/hippo.mjs" --profile "$PROFILE" install --scope user --target all --canon "$HUB")
fi

echo
echo "安装完成：$HUB"
echo "  profile：$PROFILE"
echo "  命令：$BIN_DIR/hippo、hippo-notes、hippo-skills"
if [ "$PROFILE" != "default" ]; then
  echo "  使用该 profile：export HIPPO_PROFILE=$PROFILE"
fi
echo "  自检：hippo doctor"
