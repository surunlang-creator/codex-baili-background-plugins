#!/bin/zsh
set -eu

project_dir="$(cd "$(dirname "$0")" && pwd)"
output_dir="${1:-$project_dir/dist}"
mkdir -p "$output_dir"
output_dir="$(cd "$output_dir" && pwd)"
app_name='Codex Background.app'
archive_name='Codex-Background-1.0.0-macos-arm64.zip'

if [[ -e "$output_dir/$app_name" || -e "$output_dir/$archive_name" ]]; then
  print -u2 '输出目录已存在同名产物，请指定另一个输出目录。'
  exit 1
fi

stage="$(mktemp -d "${TMPDIR:-/tmp}/codex-background-build.XXXXXX")"
trap 'rm -rf -- "$stage"' EXIT
app="$stage/$app_name"
/bin/mkdir -p "$app/Contents/Resources" "$app/Contents/MacOS" "$stage/modules"
for resource in NativeSource runtime wynneceles codex.png legacy-launcher.zsh; do
  /usr/bin/ditto --noextattr --norsrc "$project_dir/resources/$resource" "$app/Contents/Resources/$resource"
done
/bin/cp "$project_dir/resources/Info.plist" "$app/Contents/Info.plist"
/usr/bin/swiftc -module-cache-path "$stage/modules" -O -target arm64-apple-macos13 \
  "$app/Contents/Resources/NativeSource/main.swift" -o "$app/Contents/MacOS/Codex-Baili-Launcher"
/usr/bin/xattr -cr "$app"
/usr/bin/codesign --force --deep --sign - "$app"
/usr/bin/codesign --verify --deep --strict "$app"
"$app/Contents/MacOS/Codex-Baili-Launcher" --check-media
/usr/bin/ditto -c -k --sequesterRsrc --keepParent "$app" "$stage/$archive_name"
/bin/mv "$app" "$stage/$archive_name" "$output_dir/"
print "$output_dir/$archive_name"
