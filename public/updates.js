// 只在电脑上提示，陪读页没有更新按钮。下载由本机服务继续，收起设置不打断进度。
let updateInfo = null, updateTimer, updateRequest = 0, pendingUpdateAction = '', installingUpdate = false

const updateBusy = info => ['checking', 'downloading', 'installing'].includes(info?.phase)
function updateBadge() {
  const info = updateInfo
  if (!provider.isLocal || !info?.remind || !info.latest) return ''
  const label = info.phase === 'ready' ? '安装新版' : info.phase === 'downloading' ? '下载中' : '有新版'
  return btn('settings:updates', icon('ArrowUp', 15) + label, 'version-badge', label + ' · ' + info.latest)
}

function updatePanelHtml(info) {
  const { current, phase, channel, latest, notes, error, automatic, checkedAt } = info
  const installing = phase === 'installing' || installingUpdate
  const ready = phase === 'ready'
  const downloading = phase === 'downloading'
  const size = info.total ? ' · ' + (info.total / 1e6).toFixed(1) + ' MB' : ''
  const heading = installing ? '正在安装新版…' : downloading ? '正在下载 ' + latest
    : ready ? latest + ' 已准备好' : phase === 'checking' ? '正在检查更新…'
    : latest ? '发现新版本 ' + latest : phase === 'current' ? '已是最新版本' : '绘本搭子'
  const checked = checkedAt ? '上次检查于 ' + new Date(checkedAt).toLocaleString('zh-CN',
    { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''
  const home = '<a class="officialLink" href="https://huiben.chordsun.com/" target="_blank" rel="noopener">前往官网' +
    icon('ArrowUpRight', 15) + '</a>'
  let detail = '', controls = ''
  if (installing) {
    detail = '<p class="sub">' + (provider.platform === 'win32'
      ? '安装完成后窗口会自动刷新。若已关闭窗口，绘本搭子会重新打开。'
      : '正在核对应用和机型，完成后会自动重新打开绘本搭子。') + '</p>'
  } else if (downloading) {
    detail = '<progress id="updateProgress" aria-label="下载进度" value="0" max="100"></progress>' +
      '<p class="sub"><span id="updatePercent"></span> · 可以先关闭设置，继续阅读。</p>'
    controls = btn('version:cancel', '取消下载', 'chip')
  } else if (ready) {
    detail = '<p class="sub">安装包已校验。将重启绘本搭子，书库、笔记和设置都会保留。</p>'
    controls = btn('version:install', '重启安装', 'primary') + btn('close', '稍后安装', 'chip')
  } else if (phase !== 'checking') {
    if (latest && channel === 'desktop') {
      controls = btn('version:download', '下载更新' + size, 'primary')
    } else if (latest && channel === 'cli') {
      const cmd = (provider.platform === 'win32' ? 'npm.cmd' : 'npm') + ' install -g --registry=https://huiben.chordsun.com huibendazi@latest'
      detail = '<p class="sub">命令行版请在终端运行以下命令，完成后重新启动。</p><code id="updateCommand">' + cmd + '</code>'
      controls = btn('version:copy', '复制更新命令', 'primary')
    } else if (latest) {
      detail = '<p class="sub">源码运行中，请更新项目后重新启动。桌面版支持直接安装更新。</p>'
      controls = home
    }
    if (info.remind && latest && channel !== 'source')
      controls += btn('version:later', '稍后提醒', 'chip', '稍后提醒（12 小时后）')
    controls += btn('version:check', icon('RefreshCw', 16) + '检查更新', latest ? 'ghost' : 'primary')
  }
  return '<div class="sectionCard release-card"><div class="release-top">' + logo +
    '<div><h3 role="status">' + esc(heading) + '</h3><p class="sub">当前版本 ' + esc(current) +
    (channel === 'cli' ? ' · 命令行版' : channel === 'source' ? ' · 源码运行' : '') + '</p></div></div>' +
    (notes.length && !installing ? '<ul>' + notes.map(note => '<li>' + esc(note) + '</li>').join('') + '</ul>' : '') +
    detail + (error ? '<div class="version-error" role="alert">' + esc(error) + '</div>' : '') +
    (controls ? '<div class="row">' + controls + (error && channel === 'desktop' ? home : '') + '</div>' : '') +
    '</div>' + (channel === 'source' || installing ? '' :
      '<div class="prefHead auto-check"><div><strong>自动检查更新</strong>' +
      '<p class="sub">' + (checked || '仅检查版本，不会自动安装。') + '</p></div>' +
      btn('version:automatic', '<span class="toggle"></span>', 'switch', '自动检查更新',
        'role="switch" aria-checked="' + automatic + '"' + (updateBusy(info) ? ' disabled' : '')) + '</div>')
}

function paintUpdates() {
  if (!provider.isLocal || !updateInfo) return
  const slot = $('#versionSlot')
  const badge = updateBadge()
  // 下载进度刷新时保留按钮的键盘焦点。
  if (slot && slot.lastBadge !== badge) {
    slot.innerHTML = badge
    slot.lastBadge = badge
  }
  const tab = $('#tab-updates')
  if (tab) tab.classList.toggle('has-update', !!badge)
  const pane = $('#stab-updates')
  if (!pane) return
  const info = updateInfo
  const downloading = info.phase === 'downloading'
  if (!downloading || !$('#updateProgress')) {
    const active = pane.contains(document.activeElement) && document.activeElement.dataset?.do
    pane.innerHTML = updatePanelHtml(info)
    if (active) (pane.querySelector('[data-do="' + active + '"]') || pane.querySelector('button') || tab)?.focus({ preventScroll: true })
  }
  if (downloading && info.total) {
    const value = Math.floor(100 * info.received / info.total)
    $('#updateProgress').value = value
    $('#updatePercent').textContent = value + '%　' + (info.received / 1e6).toFixed(1) + ' / ' + (info.total / 1e6).toFixed(1) + ' MB'
  }
}

async function fetchUpdate(action, fields) {
  const response = await fetch('/api/updates', {
    ...(action ? { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, version: updateInfo.latest, ...fields }) } : {}),
    signal: AbortSignal.timeout(action === 'install' ? 180000 : 10000),
  })
  const data = await response.json()
  if (!response.ok) throw Error(data.error || '操作未完成，请重试。')
  return data
}

async function syncUpdates(action = '', fields = {}) {
  if (!provider.isLocal || !updateInfo || pendingUpdateAction) return
  clearTimeout(updateTimer)
  const call = ++updateRequest
  // 操作请求返回前，连点、切换设置页签和后台检查都不能抢走这次响应。
  pendingUpdateAction = action === 'auto' ? '' : action
  const button = pendingUpdateAction && $('#stab-updates [data-do="version:' + action + '"]')
  if (button) button.disabled = true
  try {
    const data = await fetchUpdate(action, fields)
    if (call !== updateRequest) return
    updateInfo = data
    if (data.phase === 'installing' && provider.platform === 'win32') waitForRelaunch()
    if (action === 'later' && button?.isConnected && !$('#stab-updates').hidden) closeModal()
  } catch (e) {
    if (call !== updateRequest) return
    if (action !== 'auto') {
      const message = e instanceof TypeError || e.name === 'TimeoutError' ? '无法连接本机工作台，请重试。' : e.message
      if (action === 'install' || action === 'automatic') notice(message)
      else {
        // 本机服务已断开时停止轮询，重连后可再点「检查更新」。
        const phase = !action && updateBusy(updateInfo) ? (updateInfo.latest ? 'available' : 'idle') : updateInfo.phase
        updateInfo = { ...updateInfo, phase, error: message }
      }
    }
  } finally {
    if (call === updateRequest) {
      pendingUpdateAction = ''
      if (button) button.disabled = false
      if (action === 'install') {
        installingUpdate = updateInfo.phase === 'installing'
        if ($('#dialogform')) $('#dialogform').inert = installingUpdate
      }
      paintUpdates()
      if (['checking','downloading'].includes(updateInfo.phase))
        updateTimer = setTimeout(() => syncUpdates(), 450)
    }
  }
}

async function waitForRelaunch() {
  // Windows 托盘重启后仍在同一端口服务，原来的窗口继续使用。
  for (let index = 0; index < 70; index++) {
    await new Promise(resolve => setTimeout(resolve, 1000))
    try {
      const r = await fetch('/api/updates', { signal: AbortSignal.timeout(1200) })
      if (r.ok && (await r.json()).phase !== 'installing') return location.reload()
    } catch {}
  }
  installingUpdate = false
  if ($('#dialogform')) $('#dialogform').inert = false
  notice('暂时未能重新连接，请重新打开绘本搭子。')
}

function startUpdates() {
  if (!provider.isLocal || !provider.updates) return
  updateInfo = provider.updates
  paintUpdates()
  if (updateInfo.result) fetchUpdate('receipt').then(({ result, current }) => {
    if (result === 'restored') notice('更新未完成，已恢复原版。请在设置中重新检查。')
    if (result === 'updated') notice('绘本搭子已更新到 ' + current)
  }).catch(() => {})
  const auto = () => {
    if (!document.hidden && updateInfo.automatic && !updateBusy(updateInfo) && !installingUpdate) syncUpdates('auto')
  }
  if (updateBusy(updateInfo)) syncUpdates()
  else auto()
  setInterval(auto, 60 * 60 * 1000)
  window.addEventListener('online', auto)
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - updateInfo.checkedAt >= 12 * 60 * 60 * 1000) auto()
  })
}

async function openUpdates() {
  if (!provider.isLocal || !updateInfo || installingUpdate || pendingUpdateAction) return
  if (modal.open && panel !== 'settings') return notice('请先完成当前操作，再检查更新。')
  if (modal.open) $('#tab-updates')?.click()
  else await settings('updates')
  if (!updateBusy(updateInfo)) await syncUpdates('check')
}

async function updateAction(action) {
  if (!provider.isLocal || !updateInfo || installingUpdate || pendingUpdateAction) return
  if (action === 'copy') {
    try {
      await navigator.clipboard.writeText($('#updateCommand').textContent)
      notice('更新命令已复制')
    } catch { notice('请选中命令手动复制。') }
    return
  }
  if (action === 'automatic') return syncUpdates(action, { enabled: !updateInfo.automatic })
  if (action === 'install' || action === 'disconnect') {
    if (updateInfo.phase !== 'ready') return
    const confirmed = action === 'disconnect' && !!$('#restartWarning')
    const warning = await prepareForClose()
    if (installingUpdate || pendingUpdateAction || !modal.open || panel !== 'settings' || $('#stab-updates')?.hidden) return
    if (closeWarning()) return notice('请先完成当前任务并保存修改，再重启安装。')
    if (returnToPrep?.dirty) return notice('备课要求还没保存，请先返回备课，完成或放弃修改后再安装。')
    if (warning && (!confirmed || !$('#restartWarning'))) {
      if ($('#restartWarning')) return $('#restartWarning button')?.focus()
      const box = document.createElement('div')
      box.id = 'restartWarning'
      box.className = 'confirmBar'
      box.innerHTML = '<span>重启会断开手机和平板的陪读连接，需要重新扫码配对。</span>' +
        btn('version:disconnect', '断开陪读并重启', 'primary')
      $('#stab-updates').append(box)
      box.querySelector('button').focus({ preventScroll: true })
      box.scrollIntoView({ block: 'nearest' })
      return
    }
    installingUpdate = true
    $('#dialogform').inert = true
    paintUpdates()
    return syncUpdates('install', { confirm: true, disconnect: confirmed && !!warning })
  }
  await syncUpdates(action)
}
