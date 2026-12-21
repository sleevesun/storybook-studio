#!/bin/zsh
set -eu
cd -- "${0:A:h}"
app="${PWD}/dist/绘本搭子.app"
if [[ -d "$app" ]]; then
  /usr/bin/open "$app"
  exit
fi
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
export PORT=47631
url="http://127.0.0.1:$PORT"
studio_ready() {
  /usr/bin/curl -fsS --max-time 2 "$url/api/status" 2>/dev/null | /usr/bin/grep -q '"app":"storybook-studio"'
}
if studio_ready; then
  /usr/bin/open "$url/"
  exit
fi
if ! command -v node >/dev/null; then
  echo "请先安装 Node.js 22 或更新版本。"
  exit 1
fi
node server.mjs &
pid=$!
for i in {1..30}; do
  if ! kill -0 "$pid" 2>/dev/null; then
    echo "工作台没有启动，请检查本机端口 $PORT。"
    exit 1
  fi
  if studio_ready; then
    /usr/bin/open "$url/"
    echo "绘本搭子已启动。使用期间请保留这个窗口。"
    wait "$pid"
    exit
  fi
  sleep 0.25
done
echo "请访问 $url/ 查看启动情况。"
wait "$pid"
