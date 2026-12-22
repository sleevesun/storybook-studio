#!/bin/zsh
set -euo pipefail
cd "${0:A:h:h}"
runtime=node-v24.24.0-darwin-arm64
cache="${STUDIO_CACHE:-${TMPDIR:-/tmp}/huibendazi-build}"
mkdir -p "$cache" dist
archive="$cache/$runtime.tar.gz"
existing_node="dist/绘本搭子.app/Contents/MacOS/node"
existing_license="dist/绘本搭子.app/Contents/Resources/Node-LICENSE"

if [[ -x "$existing_node" && -f "$existing_license" ]]; then
  node_bin="$existing_node"
  node_license="$existing_license"
else
  if [[ ! -f "$archive" ]]; then
    curl --fail --silent --show-error --location "https://nodejs.org/dist/v24.24.0/$runtime.tar.gz" -o "$archive"
  fi
  echo "a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14  $archive" | shasum -a 256 -c -
  tar -xzf "$archive" -C "$cache" "$runtime/bin/node" "$runtime/LICENSE"
  node_bin="$cache/$runtime/bin/node"
  node_license="$cache/$runtime/LICENSE"
fi

stage=$(mktemp -d "$cache/reader.XXXXXXXX")
target="dist/绘本搭子.app"
installed=0
cleanup_reader_stage() {
  if [[ "$installed" == 0 && -e "$stage/previous" ]]; then
    if [[ -e "$target" ]]; then mv "$target" "$stage/failed" || return 1; fi
    mv "$stage/previous" "$target" || return 1
    echo "构建未完成，已恢复原应用。" >&2
  fi
  rm -rf "$stage"
}
trap cleanup_reader_stage EXIT
app="$stage/绘本搭子.app"
mac="$app/Contents/MacOS"
res="$app/Contents/Resources"
mkdir -p "$mac" "$res" "$stage/Reading.iconset"
cp desktop/Info.plist "$app/Contents/"
cp "$node_bin" "$mac/node"
cp "$node_license" "$res/Node-LICENSE"
cp ./*.mjs "$res/"
cp -R public "$res/"
mkdir "$res/speech"
cp speech/*.{mjs,py,json} "$res/speech/"
swiftc -O -swift-version 5 -target arm64-apple-macosx14.0 desktop/main.swift desktop/SpeechPractice.swift -o "$mac/Reader"
swift desktop/icon.swift "$stage/icon.png"
for n in 16 32 128 256 512; do
  for m in 1 2; do
    suffix=""; if (( m == 2 ));then suffix="@2x";fi
    sips -z $((n*m)) $((n*m)) "$stage/icon.png" --out "$stage/Reading.iconset/icon_${n}x${n}${suffix}.png" >/dev/null
  done
done
iconutil -c icns "$stage/Reading.iconset" -o "$res/Reading.icns"
plutil -lint "$app/Contents/Info.plist"
xattr -cr "$app"
codesign --verify "$mac/node" || codesign -s - "$mac/node"
codesign -s - "$app"
codesign --verify --deep --strict "$app"
ditto -c -k --norsrc --noextattr --noacl --keepParent "$app" "$stage/绘本搭子-macOS.zip"
ditto -x -k "$stage/绘本搭子-macOS.zip" "$stage/check"
codesign --verify --deep --strict "$stage/check/绘本搭子.app"
if [[ -e "$target" ]]; then mv "$target" "$stage/previous"; fi
ditto --norsrc --noextattr --noacl "$app" "$target"
# 文稿同步目录会自动添加 FinderInfo。严格验证源包和解压包，再逐个比对本地副本。
diff -qr "$stage/check/绘本搭子.app/Contents" "$target/Contents"
codesign --verify --deep "$target"
mv "$stage/绘本搭子-macOS.zip" dist/
installed=1
echo "已构建 dist/绘本搭子.app 和 dist/绘本搭子-macOS.zip，应用内容与压缩包一致。"
