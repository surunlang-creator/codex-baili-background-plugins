#!/bin/zsh
set -eu

npm_dir="$(cd "$(dirname "$0")" && pwd)"
project_dir="$(dirname "$npm_dir")"
if [[ $# != 2 || ! -f "$1" ]]; then
  print -u2 '用法: npm/pack.sh 安装包.zip 输出目录'
  exit 1
fi

archive="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
mkdir -p "$2"
output_dir="$(cd "$2" && pwd)"
version="$(node -p 'require(process.argv[1]).version' "$npm_dir/package.json")"
name="Codex-Background-${version}-macos-arm64.zip"
if [[ "$(basename "$archive")" != "$name" ]]; then
  print -u2 "安装包文件名应为 $name"
  exit 1
fi

stage="$(mktemp -d "${TMPDIR:-/tmp}/codex-background-npm.XXXXXX")"
trap 'rm -rf -- "$stage"' EXIT
mkdir -p "$stage/bin" "$stage/release"
cp "$npm_dir/package.json" "$stage/"
cp "$npm_dir/bin/codex-background.mjs" "$stage/bin/"
cp "$project_dir/README.md" "$project_dir/NOTICE.md" "$project_dir/build.sh" "$stage/"
cp "$archive" "$stage/release/$name"
shasum -a 256 "$stage/release/$name" | awk '{print $1}' > "$stage/release/sha256.txt"
npm --cache "$stage/cache" pack "$stage" --pack-destination "$output_dir" --ignore-scripts
