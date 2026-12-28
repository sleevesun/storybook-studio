#!/bin/zsh
set -euo pipefail
cd "${0:A:h:h}"
version=24.24.0
machine=$(/usr/bin/uname -m)
case "$machine" in
  arm64)
    node_arch=arm64
    sha=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14
    ;;
  x86_64)
    node_arch=x64
    sha=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272
    ;;
  *) echo "无法为这台 Mac 构建应用。" >&2; exit 1 ;;
esac
runtime="node-v$version-darwin-$node_arch"
cache="${STUDIO_CACHE:-${TMPDIR:-/tmp}/huibendazi-build}"
mkdir -p "$cache" dist
archive="$cache/$runtime.tar.gz"
existing_node="dist/绘本搭子.app/Contents/MacOS/node"
existing_license="dist/绘本搭子.app/Contents/Resources/Node-LICENSE"

if [[ -x "$existing_node" && -f "$existing_license" ]] &&
    /usr/bin/lipo "$existing_node" -verify_arch "$machine" &&
    codesign --verify "$existing_node" &&
    [[ "$("$existing_node" --version)" == "v$version" ]]; then
  node_bin="$existing_node"
  node_license="$existing_license"
else
  if [[ ! -f "$archive" ]] || ! echo "$sha  $archive" | shasum -a 256 -c -; then
    partial=$(mktemp "$cache/runtime.XXXXXXXX")
    trap 'rm -f "$partial"' EXIT
    curl --fail --silent --show-error --location "https://nodejs.org/dist/v$version/$runtime.tar.gz" -o "$partial"
    echo "$sha  $partial" | shasum -a 256 -c -
    mv "$partial" "$archive"
    trap - EXIT
  fi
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
# 两个桌面端只复制清单中的应用文件，排除本地调试数据和临时脚本。
while IFS= read -r file || [[ -n "$file" ]]; do
  file=${file%$'\r'}
  [[ -n "$file" ]] || continue
  mkdir -p "$res/${file:h}"
  cp "$file" "$res/$file"
done < desktop/resources.txt
mkdir -p "$res/desktop"
cp desktop/android.mjs "$res/desktop/"
swiftc -O -swift-version 5 -target "$machine-apple-macosx14.0" desktop/main.swift desktop/SpeechPractice.swift -o "$mac/Reader"
/usr/bin/lipo "$mac/Reader" -verify_arch "$machine"
/usr/bin/lipo "$mac/node" -verify_arch "$machine"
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
# 归档标明中文路径使用 UTF-8，避免第三方解压工具将应用名称读成乱码。
(cd "$stage" && /usr/bin/python3 -m zipfile -c 绘本搭子-macOS.zip 绘本搭子.app)
ditto -x -k "$stage/绘本搭子-macOS.zip" "$stage/check"
[[ -x "$stage/check/绘本搭子.app/Contents/MacOS/Reader" && -x "$stage/check/绘本搭子.app/Contents/MacOS/node" ]]
codesign --verify --deep --strict "$stage/check/绘本搭子.app"
if [[ -e "$target" ]]; then mv "$target" "$stage/previous"; fi
ditto --norsrc --noextattr --noacl "$app" "$target"
# 文稿同步目录会自动添加 FinderInfo。严格验证源包和解压包，再逐个比对本地副本。
diff -qr "$stage/check/绘本搭子.app/Contents" "$target/Contents"
codesign --verify --deep "$target"
mv "$stage/绘本搭子-macOS.zip" dist/
installed=1
echo "已构建 dist/绘本搭子.app 和 dist/绘本搭子-macOS.zip，应用内容与压缩包一致。"
