import Cocoa
import WebKit

final class PassThroughView: NSView {
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    var window: NSWindow!
    var webView: WKWebView!
    var statusItem: NSStatusItem!
    var flagLabel: NSTextField!
    var upLabel: NSTextField!
    var downLabel: NSTextField!
    var shareLabel: NSTextField!
    var popover: NSPopover!
    var popoverWebView: WKWebView!
    var backendProcess: Process?
    var pingTimer: Timer?
    var speedTimer: Timer?
    let port = 18472

    var lastKnownIp: String?
    var previousIp: String?
    var ipChangedAlert = false
    var ipChangedAt: Date?
    var currentFlag = "🌐"
    var currentShareIcon = "🟢"
    var currentRxBps: Double = 0
    var currentTxBps: Double = 0

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        NSApp.appearance = NSAppearance(named: .darkAqua)
        setupMainMenu()
        startBackendIfNeeded()
        setupStatusBarAndPopover()
        setupMainWindow()

        waitForBackendAndLoad(attempts: 30)

        let sTimer = Timer(timeInterval: 1.0, repeats: true) { [weak self] _ in
            self?.refreshStatusBarSpeed()
        }
        RunLoop.main.add(sTimer, forMode: .common)
        speedTimer = sTimer

        let pTimer = Timer(timeInterval: 3.0, repeats: true) { [weak self] _ in
            self?.refreshStatusBarSummary()
        }
        RunLoop.main.add(pTimer, forMode: .common)
        pingTimer = pTimer
    }

    func applicationWillTerminate(_ notification: Notification) {
        speedTimer?.invalidate()
        pingTimer?.invalidate()
        if let proc = backendProcess, proc.isRunning {
            proc.terminate()
        }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        showWindow()
        return true
    }

    private func startBackendIfNeeded() {
        let resourceDir = Bundle.main.resourcePath ?? Bundle.main.bundleURL.deletingLastPathComponent().path
        let bundledServer = (resourceDir as NSString).appendingPathComponent("server.mjs")
        let fallbackDir = Bundle.main.bundleURL.deletingLastPathComponent().path
        let projectDir = FileManager.default.fileExists(atPath: bundledServer) ? resourceDir : fallbackDir
        let serverPath = (projectDir as NSString).appendingPathComponent("server.mjs")

        let home = NSHomeDirectory()
        let nodeCandidates = [
            "\(home)/.local/bin/node",
            "/opt/homebrew/bin/node",
            "/usr/local/bin/node"
        ]
        guard let nodePath = nodeCandidates.first(where: { FileManager.default.isExecutableFile(atPath: $0) }) else {
            return
        }

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: nodePath)
        proc.arguments = [serverPath]
        proc.currentDirectoryURL = URL(fileURLWithPath: projectDir)
        var env = ProcessInfo.processInfo.environment
        env["NETPULSE_PORT"] = "\(port)"
        env["NETPULSE_APP_PATH"] = Bundle.main.bundlePath
        proc.environment = env
        proc.standardOutput = FileHandle.nullDevice
        proc.standardError = FileHandle.nullDevice

        do {
            try proc.run()
            backendProcess = proc
        } catch {
            NSLog("Failed to launch Node backend: \(error)")
        }
    }

    private func setupMainMenu() {
        let mainMenu = NSMenu()

        let appMenuItem = NSMenuItem()
        mainMenu.addItem(appMenuItem)
        let appMenu = NSMenu()
        appMenu.addItem(NSMenuItem(title: "退出 NetPulse", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"))
        appMenuItem.submenu = appMenu

        let editMenuItem = NSMenuItem()
        mainMenu.addItem(editMenuItem)
        let editMenu = NSMenu(title: "编辑")
        editMenu.addItem(NSMenuItem(title: "撤销", action: Selector(("undo:")), keyEquivalent: "z"))
        editMenu.addItem(NSMenuItem(title: "重做", action: Selector(("redo:")), keyEquivalent: "Z"))
        editMenu.addItem(NSMenuItem.separator())
        editMenu.addItem(NSMenuItem(title: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x"))
        editMenu.addItem(NSMenuItem(title: "拷贝", action: #selector(NSText.copy(_:)), keyEquivalent: "c"))
        editMenu.addItem(NSMenuItem(title: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v"))
        editMenu.addItem(NSMenuItem(title: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a"))
        editMenuItem.submenu = editMenu

        NSApp.mainMenu = mainMenu
    }

    private func setupStatusBarAndPopover() {
        statusItem = NSStatusBar.system.statusItem(withLength: 110)
        if let button = statusItem.button {
            button.title = ""
            button.action = #selector(togglePopover(_:))
            button.target = self

            let container = PassThroughView(frame: NSRect(x: 0, y: 0, width: 110, height: 22))

            flagLabel = NSTextField(labelWithString: "🌐")
            flagLabel.frame = NSRect(x: 2, y: 2, width: 22, height: 18)
            flagLabel.font = NSFont.systemFont(ofSize: 13)
            flagLabel.alignment = .center
            container.addSubview(flagLabel)

            let monoFont = NSFont.monospacedSystemFont(ofSize: 9, weight: .medium)

            upLabel = NSTextField(labelWithString: "↑   0B/s")
            upLabel.frame = NSRect(x: 24, y: 11, width: 62, height: 11)
            upLabel.font = monoFont
            upLabel.alignment = .right
            container.addSubview(upLabel)

            downLabel = NSTextField(labelWithString: "↓   0B/s")
            downLabel.frame = NSRect(x: 24, y: 0, width: 62, height: 11)
            downLabel.font = monoFont
            downLabel.alignment = .right
            container.addSubview(downLabel)

            shareLabel = NSTextField(labelWithString: "🟢")
            shareLabel.frame = NSRect(x: 88, y: 3, width: 20, height: 16)
            shareLabel.font = NSFont.systemFont(ofSize: 11)
            shareLabel.alignment = .center
            container.addSubview(shareLabel)

            button.addSubview(container)
        }

        let popConfig = WKWebViewConfiguration()
        popConfig.userContentController.add(self, name: "netpulse")
        popoverWebView = WKWebView(frame: NSRect(x: 0, y: 0, width: 380, height: 500), configuration: popConfig)
        popoverWebView.setValue(false, forKey: "drawsBackground")

        let vc = NSViewController()
        vc.view = popoverWebView

        popover = NSPopover()
        popover.contentSize = NSSize(width: 380, height: 500)
        popover.behavior = .transient
        popover.animates = true
        popover.appearance = NSAppearance(named: .darkAqua)
        popover.contentViewController = vc
    }

    @objc private func togglePopover(_ sender: AnyObject?) {
        guard let button = statusItem.button else { return }
        if popover.isShown {
            popover.performClose(sender)
        } else {
            NSApp.activate(ignoringOtherApps: true)
            popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
            let prev = previousIp ?? ""
            let cur = lastKnownIp ?? ""
            popoverWebView.evaluateJavaScript("window.refreshPopover && window.refreshPopover(); window.setNativeAlert && window.setNativeAlert(\(ipChangedAlert ? "true" : "false"), '\(prev)', '\(cur)');", completionHandler: nil)
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any],
              let action = body["action"] as? String else { return }

        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            switch action {
            case "openMain":
                self.popover.performClose(nil)
                self.showWindow()
            case "clearAlert":
                self.ipChangedAlert = false
                self.refreshStatusBarSummary()
            case "quit":
                NSApp.terminate(nil)
            default:
                break
            }
        }
    }

    private func setupMainWindow() {
        let rect = NSRect(x: 0, y: 0, width: 1160, height: 680)
        window = NSWindow(
            contentRect: rect,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "NetPulse Desktop — 实时网络监测与风险评估"
        window.appearance = NSAppearance(named: .darkAqua)
        window.titlebarAppearsTransparent = false
        window.center()
        window.isReleasedWhenClosed = false

        let config = WKWebViewConfiguration()
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")
        webView = WKWebView(frame: rect, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.setValue(false, forKey: "drawsBackground")

        window.contentView = webView
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    @objc private func showWindow() {
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    private func ensureAutoStartEnabledIfMissing() {
        guard let url = URL(string: "http://127.0.0.1:\(port)/api/autostart") else { return }
        URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
            guard let self = self,
                  let data = data,
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let enabled = json["enabled"] as? Bool,
                  !enabled else { return }
            guard let postUrl = URL(string: "http://127.0.0.1:\(self.port)/api/autostart?enable=true") else { return }
            var req = URLRequest(url: postUrl)
            req.httpMethod = "POST"
            URLSession.shared.dataTask(with: req).resume()
        }.resume()
    }

    // 外部链接在系统默认浏览器打开
    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url {
            NSWorkspace.shared.open(url)
        }
        return nil
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        if let url = navigationAction.request.url,
           url.host != "127.0.0.1" && url.host != "localhost" && (url.scheme == "http" || url.scheme == "https") {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    private func waitForBackendAndLoad(attempts: Int) {
        guard let healthUrl = URL(string: "http://127.0.0.1:\(port)/api/health") else { return }
        URLSession.shared.dataTask(with: healthUrl) { [weak self] _, response, _ in
            guard let self = self else { return }
            if let http = response as? HTTPURLResponse, http.statusCode == 200 {
                DispatchQueue.main.async {
                    if let pageUrl = URL(string: "http://127.0.0.1:\(self.port)/") {
                        self.webView.load(URLRequest(url: pageUrl))
                    }
                    if let popUrl = URL(string: "http://127.0.0.1:\(self.port)/popover.html") {
                        self.popoverWebView.load(URLRequest(url: popUrl))
                    }
                    self.refreshStatusBarSummary()
                    self.ensureAutoStartEnabledIfMissing()
                }
            } else if attempts > 0 {
                DispatchQueue.global().asyncAfter(deadline: .now() + 0.15) {
                    self.waitForBackendAndLoad(attempts: attempts - 1)
                }
            } else {
                DispatchQueue.main.async {
                    self.webView.loadHTMLString(
                        "<html><body style='background:#0b0f17;color:#e6edf7;font-family:-apple-system;padding:32px'><h2>NetPulse 后端启动超时</h2><p>请检查端口 \(self.port) 或手动运行 node server.mjs。</p></body></html>",
                        baseURL: nil
                    )
                }
            }
        }.resume()
    }

    private func formatFixed4Speed(_ bps: Double) -> String {
        if bps < 1024 {
            return String(format: "%4dB/s", max(0, Int(bps)))
        }
        let kbps = bps / 1024.0
        if kbps < 100 {
            return String(format: "%4.1fK/s", kbps)
        }
        if kbps < 1024 {
            return String(format: "%4dK/s", Int(kbps))
        }
        let mbps = kbps / 1024.0
        if mbps < 10 {
            return String(format: "%4.2fM/s", mbps)
        }
        if mbps < 100 {
            return String(format: "%4.1fM/s", mbps)
        }
        if mbps < 1024 {
            return String(format: "%4dM/s", Int(mbps))
        }
        let gbps = mbps / 1024.0
        return String(format: "%4.1fG/s", gbps)
    }

    private func renderStatusBarTitle() {
        if ipChangedAlert, let changedAt = ipChangedAt, Date().timeIntervalSince(changedAt) >= 12.0 {
            ipChangedAlert = false
            ipChangedAt = nil
        }

        flagLabel?.stringValue = currentFlag
        upLabel?.stringValue = "↑\(formatFixed4Speed(currentTxBps))"
        downLabel?.stringValue = "↓\(formatFixed4Speed(currentRxBps))"
        shareLabel?.stringValue = currentShareIcon

        let textColor: NSColor = ipChangedAlert ? .systemRed : .labelColor
        let font = NSFont.monospacedSystemFont(ofSize: 9, weight: ipChangedAlert ? .bold : .medium)
        upLabel?.textColor = textColor
        downLabel?.textColor = textColor
        upLabel?.font = font
        downLabel?.font = font
    }

    private func refreshStatusBarSpeed() {
        guard let url = URL(string: "http://127.0.0.1:\(port)/api/local") else { return }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 2.0)
        req.httpMethod = "GET"
        URLSession.shared.dataTask(with: req) { [weak self] data, _, _ in
            guard let self = self,
                  let data = data,
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let traffic = json["traffic"] as? [String: Any] else { return }

            let rx = (traffic["rxBps"] as? Double) ?? Double((traffic["rxBps"] as? Int) ?? 0)
            let tx = (traffic["txBps"] as? Double) ?? Double((traffic["txBps"] as? Int) ?? 0)

            DispatchQueue.main.async {
                self.currentRxBps = rx
                self.currentTxBps = tx
                self.renderStatusBarTitle()
            }
        }.resume()
    }

    private func refreshStatusBarSummary() {
        guard let url = URL(string: "http://127.0.0.1:\(port)/api/statusbar") else { return }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 4.0)
        req.httpMethod = "GET"
        URLSession.shared.dataTask(with: req) { [weak self] data, _, _ in
            guard let self = self,
                  let data = data,
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }

            let ip = (json["ip"] as? String) ?? "未知"
            let flag = (json["flag"] as? String) ?? "🌐"
            let sharedGrade = (json["sharedGrade"] as? String) ?? "优"

            DispatchQueue.main.async {
                var didChange = false
                if ip != "离线" && ip != "未知" {
                    if let prev = self.lastKnownIp, prev != ip {
                        self.previousIp = prev
                        self.ipChangedAlert = true
                        self.ipChangedAt = Date()
                        didChange = true
                    }
                    self.lastKnownIp = ip
                }

                self.currentFlag = flag
                self.currentShareIcon = ip == "离线" ? "⚪" : (sharedGrade == "优" ? "🟢" : sharedGrade == "差" ? "🔴" : "🟡")
                self.renderStatusBarTitle()

                if didChange && self.popover.isShown {
                    let prev = self.previousIp ?? ""
                    self.popoverWebView.evaluateJavaScript("window.refreshPopover && window.refreshPopover(); window.setNativeAlert && window.setNativeAlert(true, '\(prev)', '\(ip)');", completionHandler: nil)
                }
            }
        }.resume()
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.run()
