'use strict'

const select = (selector) => document.querySelector(selector)
const platform = navigator.userAgentData?.platform || navigator.platform || ''
const windows = /win/i.test(platform)
const handheld =
  /Android|iPhone|iPod|iPad|Mobile/i.test(navigator.userAgent) ||
  (/Mac/i.test(platform) && navigator.maxTouchPoints > 1)
document.body.classList.toggle('windows', windows)
document.body.classList.toggle('handset', handheld)

const packages = [...document.querySelectorAll('#packages a[data-variant]')]
const localFiles = new Map(packages.map((link) => [link, link.getAttribute('href')]))
if (windows) packages.sort((a, b) => Number(b.dataset.os === 'win') - Number(a.dataset.os === 'win'))
for (const link of packages) {
  select('#packages .alternate').append(link)
  select('#' + link.dataset.os + '-guide .alternate').append(link.cloneNode(true))
}

// 只使用浏览器提供的处理器信息。未给出架构时，保留首页标明的默认版本和手动选择入口。
async function suggestVersion() {
  if (handheld || !(windows || /Mac/i.test(platform))) return
  const details = await navigator.userAgentData?.getHighEntropyValues?.(['architecture'])
  const macIntel = !windows && details?.architecture === 'x86'
  const winArm = windows && details?.architecture === 'arm'
  if ((!macIntel && !winArm) || select('dialog[open]')) return
  const os = windows ? 'win' : 'mac'
  const link = packages.find((item) => item.dataset.variant === (winArm ? 'arm' : 'intel'))
  const main = select('.' + os + 'unit .dl')
  main.href = localFiles.get(link)
  link.parentElement.prepend(link)
  const guide = select('#' + os + '-guide .alternate')
  guide.prepend(guide.querySelector('[data-variant="' + link.dataset.variant + '"]'))
  select('#' + os + '-hint').textContent = winArm ? 'ARM64 · Windows 10 / 11' : 'Intel · macOS 14+'
}
suggestVersion().catch(() => {})

function chooseSystem(os) {
  select('#pair-tip').hidden = os === 'cli'
  for (const button of document.querySelectorAll('[data-choose]')) {
    const active = button.dataset.choose === os
    button.setAttribute('aria-pressed', String(active))
    select('#' + button.dataset.choose + '-guide').hidden = !active
  }
}
for (const button of document.querySelectorAll('[data-choose]')) {
  button.addEventListener('click', () => chooseSystem(button.dataset.choose))
}

function show(dialog) {
  select('dialog[open]')?.close()
  dialog.showModal()
  dialog.scrollTop = 0
}

if (windows) {
  // PowerShell 也能直接执行 .cmd，无需调整脚本执行策略。
  for (const code of document.querySelectorAll('#cli-guide code')) {
    code.firstChild.data = code.firstChild.data.replace(/^\S+/, '$&.cmd')
  }
}
for (const button of document.querySelectorAll('.command button')) {
  const code = button.previousElementSibling
  const feedback = button.querySelector('[role=status]')
  let reset
  button.addEventListener('click', async () => {
    clearTimeout(reset)
    try {
      await navigator.clipboard.writeText(code.textContent)
      feedback.textContent = '已复制'
    } catch {
      window.getSelection().selectAllChildren(code)
      feedback.textContent = '请手动复制'
    }
    reset = setTimeout(() => (feedback.textContent = '复制'), 2500)
  })
}

const install = select('#install')
function showCli() {
  if (location.hash === '#cli') {
    chooseSystem('cli')
    show(install)
  } else if (install.open) install.close()
}
window.addEventListener('hashchange', showCli)
install.addEventListener('close', () => {
  if (location.hash === '#cli') history.replaceState(null, '', location.pathname + location.search)
})
showCli()

for (const button of document.querySelectorAll('[data-pane]')) {
  button.addEventListener('click', () => {
    if (button.dataset.pane === 'install') chooseSystem(windows ? 'win' : 'mac')
    if (button.dataset.pane === 'packages') {
      const backup = button.hasAttribute('data-github')
      select('#package-title').textContent = backup ? '从 GitHub 下载' : '选择安装包'
      for (const link of packages) {
        link.href = backup ? link.dataset.backup : localFiles.get(link)
        link.toggleAttribute('download', !backup)
      }
    }
    show(select('#' + button.dataset.pane))
  })
}

for (const button of document.querySelectorAll('[data-preview]')) {
  button.addEventListener('click', () => {
    const image = button.querySelector('img')
    // 先展示已加载的缩略图。切换截图时，前一次请求只能更新已移除的图片。
    const preview = image.cloneNode()
    select('#shot img').replaceWith(preview)
    show(select('#shot'))
    const full = new Image()
    full.src = image.dataset.full
    full
      .decode()
      .then(() => {
        preview.src = full.src
      })
      .catch(() => {
        // 弱网下保留预览，关闭再点开时可以重试。
      })
  })
}
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.querySelector('.dismiss').addEventListener('click', () => dialog.close())
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return
    const rect = dialog.getBoundingClientRect()
    if (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    )
      dialog.close()
  })
}

select('#copy-release').addEventListener('click', async () => {
  const input = select('.portable input')
  const status = select('#copied')
  if (location.hostname === new URL(input.defaultValue).hostname) input.value = location.origin + '/'
  try {
    await navigator.clipboard.writeText(input.value)
    input.hidden = true
    status.textContent = '已复制，请在电脑浏览器中打开。'
  } catch {
    input.hidden = false
    input.focus()
    input.select()
    status.textContent = '长按下方链接即可复制。'
  }
})
