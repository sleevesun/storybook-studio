import AppKit
import WebKit
import Foundation
import UniformTypeIdentifiers

// 原生桥仅为当前本机窗口提供系统选目录、打印与离线英语听辨。
final class ShelfBridge: NSObject, WKScriptMessageHandlerWithReply {
    var origin: URL!
    let speech = SpeechPractice()

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage,
        replyHandler: @escaping (Any?, String?) -> Void
    ) {
        guard message.frameInfo.isMainFrame,
              let url = message.frameInfo.request.url,
              url.scheme == origin.scheme,
              url.host == origin.host,
              url.port == origin.port,
              let args = message.body as? [String: Any],
              let op = args["op"] as? String else {
            replyHandler(nil, "无法读取请求")
            return
        }
        if op == "recognizeSpeech", let pcm = args["pcm"] as? String {
            speech.recognize(pcm, replyHandler: replyHandler)
            return
        }
        if op == "cancelSpeech" {
            speech.cancel()
            replyHandler(true, nil)
            return
        }
        if op == "saveSheet", let text = args["text"] as? String, let title = args["title"] as? String,
           let window = message.webView?.window {
            let panel = NSSavePanel()
            panel.nameFieldStringValue = title.replacingOccurrences(of: "/", with: "／") + "-共读小抄.md"
            panel.beginSheetModal(for: window) { result in
                guard result == .OK, let url = panel.url else { replyHandler(false, nil); return }
                do {
                    try text.write(to: url, atomically: true, encoding: .utf8)
                    replyHandler(true, nil)
                } catch {
                    replyHandler(nil, "共读小抄未能保存")
                }
            }
            return
        }
        if op == "printSheet", let web = message.webView, let window = web.window {
            let info = NSPrintInfo.shared.copy() as! NSPrintInfo
            info.horizontalPagination = .fit
            info.isVerticallyCentered = false
            let printJob = web.printOperation(with: info)
            printJob.view?.frame = web.bounds
            printJob.runModal(for: window, delegate: nil, didRun: nil, contextInfo: nil)
            replyHandler(true, nil)
            return
        }
        if op == "pickFolder" {
            let panel = NSOpenPanel()
            panel.title = (args["title"] as? String) ?? "选择书库文件夹"
            panel.prompt = "选择"
            panel.canChooseDirectories = true
            panel.canChooseFiles = false
            panel.canCreateDirectories = true
            if panel.runModal() == .OK, let target = panel.url {
                replyHandler(target.path, nil)
            } else {
                replyHandler(nil, nil)
            }
            return
        }
        replyHandler(nil, "不支持的操作")
    }
}

final class Studio: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private var window: NSWindow!
    private var web: WKWebView!
    private let backend = Process()
    private let keepAlive = Pipe()
    private let stdoutPipe = Pipe()
    private let stderrPipe = Pipe()
    private let bridge = ShelfBridge()
    private var closing = false
    private var checkingExit = false
    private var logHandle: FileHandle?

    private func openLogFile() {
        let fm = FileManager.default
        guard let logsDir = fm.urls(for: .libraryDirectory, in: .userDomainMask).first?
            .appendingPathComponent("Logs", isDirectory: true) else { return }
        try? fm.createDirectory(at: logsDir, withIntermediateDirectories: true)
        let logFile = logsDir.appendingPathComponent("绘本搭子.log")
        if !fm.fileExists(atPath: logFile.path) {
            fm.createFile(atPath: logFile.path, contents: nil)
        }
        logHandle = try? FileHandle(forWritingTo: logFile)
        _ = try? logHandle?.seekToEnd()
    }

    private func writeLog(_ data: Data) {
        guard !data.isEmpty else { return }
        _ = try? logHandle?.write(contentsOf: data)
    }

    // 逐行读取直到收到本机服务地址，避免单次 availableData 分片或前置警告导致启动失败。
    private func readStartupURL(from handle: FileHandle, timeout: TimeInterval = 12) throws -> URL {
        let deadline = Date().addingTimeInterval(timeout)
        var buffer = Data()
        let semaphore = DispatchSemaphore(value: 0)
        var foundURL: URL?

        handle.readabilityHandler = { [weak self] fh in
            let chunk = fh.availableData
            if chunk.isEmpty {
                fh.readabilityHandler = nil
                semaphore.signal()
                return
            }
            self?.writeLog(chunk)
            if foundURL != nil { return }
            buffer.append(chunk)
            if let text = String(data: buffer, encoding: .utf8) {
                for rawLine in text.components(separatedBy: .newlines) {
                    let trimmed = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
                    if let url = URL(string: trimmed),
                       url.scheme == "http",
                       url.host == "127.0.0.1",
                       url.port != nil {
                        foundURL = url
                        semaphore.signal()
                        return
                    }
                }
            }
        }

        let remaining = max(0.1, deadline.timeIntervalSinceNow)
        _ = semaphore.wait(timeout: .now() + remaining)
        if let url = foundURL {
            return url
        }
        throw NSError(
            domain: "Reader",
            code: 1,
            userInfo: [NSLocalizedDescriptionKey: "本机服务未正常启动，请检查 ~/Library/Logs/绘本搭子.log 或重新打开应用。"]
        )
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()
        openLogFile()
        do {
            let root = Bundle.main.resourceURL!.resolvingSymlinksInPath()
            backend.executableURL = Bundle.main.executableURL!.deletingLastPathComponent().appendingPathComponent("node")
            backend.currentDirectoryURL = root
            backend.arguments = [root.appendingPathComponent("server.mjs").path]
            var env = ProcessInfo.processInfo.environment.filter {
                [
                    "PATH", "HOME", "LANG", "USER", "TMPDIR", "LOGNAME", "LC_ALL",
                    "ANDROID_HOME", "ANDROID_SDK_ROOT", "STUDIO_CONFIG_DIR", "STUDIO_SHELF_DIR",
                    "CODEX_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME",
                    "NPM_CONFIG_USERCONFIG", "CODEBUDDY_HOME", "CODEBUDDY_CONFIG_DIR",
                    "QODER_CONFIG_DIR", "QODERCN_CONFIG_DIR", "ANTHROPIC_CONFIG_DIR", "CLAUDE_CONFIG_DIR",
                    "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY",
                    "https_proxy", "http_proxy", "no_proxy",
                    "ALL_PROXY", "all_proxy", "WSS_PROXY", "wss_proxy",
                    "NODE_EXTRA_CA_CERTS", "STUDIO_UPDATE_RETURN",
                ].contains($0.key)
            }
            env["STUDIO_DESKTOP"] = "yes"
            env["NODE_USE_ENV_PROXY"] = "1"
            if env["STUDIO_CONFIG_DIR"] == nil, let legacyChoice = UserDefaults.standard.string(forKey: "service") {
                env["STUDIO_LEGACY_CHOICE"] = legacyChoice
            }
            if env["STUDIO_CONFIG_DIR"] == nil, let legacyShelf = UserDefaults.standard.string(forKey: "shelf"),
               FileManager.default.fileExists(atPath: legacyShelf) {
                env["STUDIO_LEGACY_SHELF"] = legacyShelf
            }
            env["PATH"] = backend.executableURL!.deletingLastPathComponent().path + ":" + (env["PATH"] ?? "/usr/bin:/bin")
            backend.environment = env
            backend.standardInput = keepAlive
            backend.standardOutput = stdoutPipe
            backend.standardError = stderrPipe
            stderrPipe.fileHandleForReading.readabilityHandler = { [weak self] fh in
                let data = fh.availableData
                if data.isEmpty {
                    fh.readabilityHandler = nil
                } else {
                    self?.writeLog(data)
                }
            }
            backend.terminationHandler = { [weak self] process in
                DispatchQueue.main.async {
                    guard let self = self, !self.closing else { return }
                    if process.terminationReason == .exit && process.terminationStatus == 42 {
                        self.closing = true
                        NSApp.terminate(nil)
                        return
                    }
                    self.fail("本机服务已退出，请查看 ~/Library/Logs/绘本搭子.log 或重新打开应用。")
                }
            }
            try backend.run()
            let url = try readStartupURL(from: stdoutPipe.fileHandleForReading)
            bridge.origin = url

            let config = WKWebViewConfiguration()
            config.websiteDataStore = .nonPersistent()
            config.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: "shelf")
            web = WKWebView(frame: .zero, configuration: config)
            web.uiDelegate = self
            web.navigationDelegate = self

            let screen = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
            let size = NSSize(width: min(screen.width - 52, 1380), height: min(screen.height - 75, 884))
            window = NSWindow(
                contentRect: NSRect(origin: .zero, size: size),
                styleMask: [.titled, .closable, .miniaturizable, .resizable],
                backing: .buffered,
                defer: false
            )
            window.title = "绘本搭子"
            window.delegate = self
            window.minSize = NSSize(width: 640, height: 540)
            window.contentView = web
            window.center()
            window.setFrameAutosaveName("ReaderWindow")
            window.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
            web.load(URLRequest(url: url))
        } catch {
            fail(error.localizedDescription)
        }
    }

    func fail(_ message: String) {
        guard !closing else { return }
        closing = true
        if web == nil, let receipt = ProcessInfo.processInfo.environment["STUDIO_UPDATE_RETURN"],
           receipt.hasPrefix(".studio-update-"), !receipt.hasSuffix("-failed") {
            // 切换后第一次启动失败，由更新程序恢复原版，不让弹窗阻塞回退。
            NSApp.terminate(nil)
            return
        }
        let a = NSAlert()
        a.messageText = "无法打开绘本搭子"
        a.informativeText = message
        a.runModal()
        NSApp.terminate(nil)
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor nav: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        if nav.navigationType == .linkActivated, let url = nav.request.url,
           [
               "https://huiben.chordsun.com/",
               "https://www.workbuddy.cn/",
               "https://www.doubao.com/work",
               "https://www.codebuddy.cn/docs/cli/installation",
               "https://opencode.ai/docs/console/models/",
               "https://developers.openai.com/codex/cli/",
               "https://antigravity.google/docs/getting-started/?tab=cli",
               "https://www.npmjs.com/package/@bytedance/doubao-cli"
           ].contains(url.absoluteString) {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        // 只允许来自当前工作台的本地 Blob 触发用户点击的文件下载。
        if nav.shouldPerformDownload, nav.navigationType == .linkActivated,
           nav.request.url?.absoluteString.hasPrefix("blob:" + bridge.origin.absoluteString) == true {
            decisionHandler(.download)
            return
        }
        guard let url = nav.request.url,
              url.host == bridge.origin.host,
              url.port == bridge.origin.port,
              url.scheme == "http" else {
            decisionHandler(.cancel)
            return
        }
        if nav.shouldPerformDownload || url.path.hasSuffix("/export") {
            decisionHandler(.download)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(
        _ download: WKDownload,
        decideDestinationUsing response: URLResponse,
        suggestedFilename: String,
        completionHandler: @escaping (URL?) -> Void
    ) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename
        panel.beginSheetModal(for: window) { result in
            completionHandler(result == .OK ? panel.url : nil)
        }
    }

    func webView(
        _ webView: WKWebView,
        runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping ([URL]?) -> Void
    ) {
        let p = NSOpenPanel()
        p.allowedContentTypes = [.image, .pdf]
        p.allowsMultipleSelection = parameters.allowsMultipleSelection
        p.beginSheetModal(for: window) { result in
            completionHandler(result == .OK ? p.urls : nil)
        }
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        if closing { return true }
        if !checkingExit { NSApp.terminate(nil) }
        return false
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard !closing, let web, backend.isRunning else { return .terminateNow }
        if checkingExit { return .terminateLater }
        checkingExit = true
        // 关闭窗口和 ⌘Q 都必须先等本机服务确认最后一次写入。
        web.callAsyncJavaScript(
            "return typeof prepareForClose === 'function' ? await prepareForClose() : ''",
            arguments: [:], in: nil, in: .page
        ) { [weak self] result in
            let warning = (try? result.get()) as? String ?? "未能确认保存结果，直接退出可能丢失修改。"
            var quit = true
            if !warning.isEmpty {
                let alert = NSAlert()
                alert.messageText = "确定退出绘本搭子吗？"
                alert.informativeText = warning
                alert.addButton(withTitle: "返回工作台")
                alert.addButton(withTitle: "仍然退出")
                quit = alert.runModal() == .alertSecondButtonReturn
            }
            self?.closing = quit
            self?.checkingExit = false
            sender.reply(toApplicationShouldTerminate: quit)
        }
        return .terminateLater
    }

    func applicationWillTerminate(_ notification: Notification) {
        closing = true
        bridge.speech.cancel()
        stdoutPipe.fileHandleForReading.readabilityHandler = nil
        stderrPipe.fileHandleForReading.readabilityHandler = nil
        try? keepAlive.fileHandleForWriting.close()
        try? logHandle?.close()
    }

    @objc func checkForUpdates() {
        web?.evaluateJavaScript("openUpdates()")
    }
    @objc func preferences() { web?.evaluateJavaScript("if(!document.querySelector('dialog').open)settings('model')") }
    @objc func openLan() { web?.evaluateJavaScript("if(!document.querySelector('dialog').open)settings('library')") }
    @objc func reveal() { web?.evaluateJavaScript("revealShelfFolder()") }

    func buildMenu() {
        let main = NSMenu()
        func menu(_ name: String) -> NSMenu {
            let item = NSMenuItem()
            main.addItem(item)
            let sm = NSMenu(title: name)
            item.submenu = sm
            return sm
        }
        let app = menu("绘本搭子")
        app.addItem(withTitle: "关于绘本搭子", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(withTitle: "检查更新…", action: #selector(checkForUpdates), keyEquivalent: "").target = self
        app.addItem(withTitle: "设置…", action: #selector(preferences), keyEquivalent: ",").target = self
        app.addItem(withTitle: "手机和平板陪读…", action: #selector(openLan), keyEquivalent: "l").target = self
        app.addItem(withTitle: "在访达中打开书库", action: #selector(reveal), keyEquivalent: "").target = self
        app.addItem(.separator())
        app.addItem(withTitle: "隐藏绘本搭子", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "退出绘本搭子", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let edit = menu("编辑")
        for (n, a, k) in [("撤销", "undo:", "z"), ("重做", "redo:", "Z"), ("剪切", "cut:", "x"), ("复制", "copy:", "c"), ("粘贴", "paste:", "v"), ("全选", "selectAll:", "a")] {
            edit.addItem(withTitle: n, action: NSSelectorFromString(a), keyEquivalent: k)
        }
        let w = menu("窗口")
        w.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        w.addItem(withTitle: "关闭", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        NSApp.mainMenu = main
    }
}

let app = NSApplication.shared
let delegate = Studio()
app.setActivationPolicy(.regular)
app.delegate = delegate
app.run()
