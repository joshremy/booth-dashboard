// Booth Dashboard menu bar app.
// Runs the Node server in the background and puts a control menu in the macOS menu bar,
// the same way Bitfocus Companion does. Build with mac/build.sh.
import Cocoa
import CoreImage

let bundleID = "com.northcoast.boothdashboard"

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
  // MARK: state
  enum State: Equatable { case starting, running, stopped, failed(String) }

  var statusItem: NSStatusItem!
  let menu = NSMenu()
  var state: State = .starting
  var child: Process?
  var status: [String: Any]?          // last reply from /api/status
  var userStopped = false
  var quitting = false
  var crashTimes: [Date] = []
  var pollTimer: Timer?
  var openWhenReady: String?          // "edit" / "operate" once the server answers
  var qrWindow: NSWindow?
  var qrPopup: NSPopUpButton?
  var qrImageView: NSImageView?
  var qrLabel: NSTextField?
  let defaults = UserDefaults.standard

  /// The standalone app (built by mac/package.sh) carries the server inside itself, in Contents/Resources/app,
  /// with its own Node.js in Contents/MacOS. It keeps your data in ~/Library/Application Support/Booth Dashboard.
  static let bundledServer = Bundle.main.bundleURL.appendingPathComponent("Contents/Resources/app")
  let packaged = FileManager.default.fileExists(atPath: AppDelegate.bundledServer.appendingPathComponent("server.js").path)
  /// Where an older Booth Dashboard (the folder version) usually lived. Its data is copied from here once.
  static let legacyDir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Desktop/Booth Dashboard")

  lazy var dir: URL = {
    if packaged { return AppDelegate.bundledServer }
    // The source version: the app lives inside the Booth Dashboard folder, next to server.js.
    let beside = Bundle.main.bundleURL.deletingLastPathComponent()
    if FileManager.default.fileExists(atPath: beside.appendingPathComponent("server.js").path) { return beside }
    // otherwise the usual place: a "Booth Dashboard" folder on this user's Desktop
    return AppDelegate.legacyDir
  }()
  lazy var dataDir: URL = {
    if packaged {
      let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      return support.appendingPathComponent("Booth Dashboard")
    }
    return dir.appendingPathComponent("data")
  }()
  /// Node.js inside the standalone app: the official build for this Mac's processor.
  var bundledNode: URL {
    #if arch(arm64)
    let name = "node-arm64"
    #else
    let name = "node-x64"
    #endif
    return Bundle.main.bundleURL.appendingPathComponent("Contents/MacOS/\(name)")
  }
  var logURL: URL { dataDir.appendingPathComponent("server.log") }
  var pidURL: URL { dataDir.appendingPathComponent("server.pid") }
  var launchAgentURL: URL {
    FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/LaunchAgents/\(bundleID).plist")
  }

  var port: Int {
    if let d = try? Data(contentsOf: dataDir.appendingPathComponent("settings.json")),
       let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any] {
      if let p = j["port"] as? Int { return p }
      if let s = j["port"] as? String, let p = Int(s) { return p }
    }
    return 8080
  }

  // MARK: lifecycle
  func applicationDidFinishLaunching(_ note: Notification) {
    // Has a Booth Dashboard app run on this Mac before? (macOS saves its menu bar icon's position.)
    let usedBefore = !(defaults.persistentDomain(forName: bundleID) ?? [:]).isEmpty
    defaults.register(defaults: ["openOnStart": true])
    if packaged { copyLegacyData(usedBefore: usedBefore) }
    updateLaunchAgentPath()
    statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    menu.delegate = self
    menu.autoenablesItems = false
    statusItem.menu = menu
    updateIcon()

    let background = CommandLine.arguments.contains("--background")
    if !background && defaults.bool(forKey: "openOnStart") { openWhenReady = "edit" }

    // Is a server already running (e.g. started from the Terminal)?
    fetchStatus { kind, json in
      switch kind {
      case .current:
        self.status = json; self.state = .running; self.updateIcon(); self.openPendingGUI()
      case .outdated:
        // An older copy of the server is running: restart it so the new code is used.
        self.stopServer(markUserStopped: false) { self.startServer() }
      case .none:
        self.startServer()
      }
    }
    pollTimer = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in self?.poll() }
  }

  // Double-clicking the app again while it is running opens the editor (like Companion's "Launch GUI").
  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
    openGUI("edit"); return false
  }

  func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    if quitting { return .terminateNow }
    quitting = true
    pollTimer?.invalidate()
    if child == nil && status == nil { return .terminateNow }
    stopServer(markUserStopped: true) { NSApp.reply(toApplicationShouldTerminate: true) }
    return .terminateLater
  }

  // MARK: moving from the folder version
  /// The first time the standalone app runs, copy the dashboard, settings and backups from the folder
  /// version (~/Desktop/Booth Dashboard/data). It only copies: the old folder is left as it was.
  func copyLegacyData(usedBefore: Bool) {
    let fm = FileManager.default
    let has = { (d: URL) in ["dashboard.json", "settings.json"].contains { fm.fileExists(atPath: d.appendingPathComponent($0).path) } }
    // Already set up, or a Mac that never ran the folder version (so we don't ask to look in the Desktop folder).
    if has(dataDir) || !usedBefore { return }
    let old = AppDelegate.legacyDir.appendingPathComponent("data")
    guard has(old) else { return }
    do {
      try fm.createDirectory(at: dataDir, withIntermediateDirectories: true)
      for name in try fm.contentsOfDirectory(atPath: old.path) where name != "server.pid" && name != ".DS_Store" {
        let dest = dataDir.appendingPathComponent(name)
        if !fm.fileExists(atPath: dest.path) { try fm.copyItem(at: old.appendingPathComponent(name), to: dest) }
      }
      alert("Your dashboard was copied over",
            "Booth Dashboard now keeps its data in your Library (choose Show Data Folder in its menu). Your dashboard, settings and backups were copied from \(old.path). The old folder hasn't been changed. Once everything looks right you can delete it.")
    } catch {
      alert("Couldn't copy your old dashboard", "\(error.localizedDescription)\n\nYou can copy the files from \(old.path) yourself: choose Quit Booth Dashboard, copy them into the folder that Show Data Folder opens, then start Booth Dashboard again.")
    }
  }

  /// If Launch at Login was turned on by another copy of the app (for example the old folder version), point it at this one.
  func updateLaunchAgentPath() {
    guard let d = try? Data(contentsOf: launchAgentURL),
          let plist = try? PropertyListSerialization.propertyList(from: d, format: nil) as? [String: Any],
          let args = plist["ProgramArguments"] as? [String], !args.contains(Bundle.main.bundlePath) else { return }
    try? FileManager.default.removeItem(at: launchAgentURL)
    toggleLogin()
  }

  // MARK: server process
  func findNode() -> String? {
    if packaged, FileManager.default.isExecutableFile(atPath: bundledNode.path) { return bundledNode.path }
    for p in ["/usr/local/bin/node", "/opt/homebrew/bin/node", "/usr/bin/node"] where FileManager.default.isExecutableFile(atPath: p) { return p }
    // Fall back to the login shell's PATH (nvm, asdf, …)
    let out = run("/bin/zsh", ["-lc", "command -v node"]).trimmingCharacters(in: .whitespacesAndNewlines)
    return out.isEmpty ? nil : out
  }

  func startServer() {
    if let c = child, c.isRunning { return }
    guard !quitting else { return }
    child = nil
    userStopped = false
    state = .starting; updateIcon()
    guard let node = findNode() else {
      state = .failed("Node.js isn't installed"); updateIcon()
      alert("Node.js not found", "Booth Dashboard needs Node.js. Install it from nodejs.org, then choose Start Server.")
      return
    }
    let fm = FileManager.default
    try? fm.createDirectory(at: dataDir, withIntermediateDirectories: true)
    // Keep the log from growing forever.
    if let size = (try? fm.attributesOfItem(atPath: logURL.path))?[.size] as? Int, size > 5_000_000 {
      let old = dataDir.appendingPathComponent("server.old.log")
      try? fm.removeItem(at: old); try? fm.moveItem(at: logURL, to: old)
    }
    if !fm.fileExists(atPath: logURL.path) { fm.createFile(atPath: logURL.path, contents: nil) }
    guard let log = try? FileHandle(forWritingTo: logURL) else { state = .failed("Can't write the log"); updateIcon(); return }
    log.seekToEndOfFile()
    log.write("\n=== Started from the menu bar app \(Date()) ===\n".data(using: .utf8)!)

    let p = Process()
    p.executableURL = URL(fileURLWithPath: node)
    p.arguments = ["server.js"]
    p.currentDirectoryURL = dir
    var env = ProcessInfo.processInfo.environment
    env["PATH"] = "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin:" + (env["PATH"] ?? "")
    env["DATA_DIR"] = dataDir.path
    if packaged { env["NDI_BRIDGE"] = Bundle.main.bundleURL.appendingPathComponent("Contents/MacOS/ndi-bridge").path }
    p.environment = env
    p.standardInput = FileHandle.nullDevice
    p.standardOutput = log
    p.standardError = log
    p.terminationHandler = { [weak self] proc in DispatchQueue.main.async { self?.childExited(proc) } }
    do { try p.run() } catch {
      state = .failed("Couldn't start: \(error.localizedDescription)"); updateIcon(); return
    }
    child = p
    try? "\(p.processIdentifier)".write(to: pidURL, atomically: true, encoding: .utf8)
  }

  func childExited(_ proc: Process) {
    guard child === proc else { return }   // an old server we already replaced
    child = nil
    try? FileManager.default.removeItem(at: pidURL)
    status = nil
    if quitting || userStopped { state = .stopped; updateIcon(); return }
    // Stopped on purpose from elsewhere (Stop Booth Dashboard.command, kill): don't fight it.
    if proc.terminationReason == .uncaughtSignal && [SIGTERM, SIGINT, SIGKILL].contains(proc.terminationStatus) {
      userStopped = true; state = .stopped; updateIcon(); return
    }
    // Crashed: restart, but give up if it keeps happening.
    let now = Date()
    crashTimes = crashTimes.filter { now.timeIntervalSince($0) < 60 } + [now]
    if crashTimes.count >= 5 {
      state = .failed("The server keeps stopping — see Show Log"); updateIcon(); return
    }
    state = .starting; updateIcon()
    DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
      guard let self, !self.userStopped, !self.quitting else { return }
      self.startServer()
    }
  }

  /// Stops our own server, or one started some other way (e.g. from the Terminal).
  func stopServer(markUserStopped: Bool, then done: @escaping () -> Void = {}) {
    if markUserStopped { userStopped = true }
    var pids: [pid_t] = []
    if let c = child, c.isRunning { pids.append(c.processIdentifier) }
    else if let p = status?["pid"] as? Int { pids.append(pid_t(p)) }
    else { pids = listeningNodePids() }
    let ourChild = child
    if ourChild == nil { userStopped = true }   // external process: its exit isn't reported to us
    for p in pids { kill(p, SIGTERM) }
    state = .stopped; status = nil; updateIcon()
    DispatchQueue.global().async {
      // Our own child: Process reaps it, so watch isRunning. Others: probe with kill(pid, 0).
      let alive: (pid_t) -> Bool = { p in
        if let c = ourChild, c.processIdentifier == p { return c.isRunning }
        return kill(p, 0) == 0
      }
      for _ in 0..<40 where pids.contains(where: alive) { usleep(100_000) }
      for p in pids where alive(p) { kill(p, SIGKILL) }
      for _ in 0..<20 where pids.contains(where: alive) { usleep(50_000) }
      // Run the completion even while the main thread is inside Quit's wait loop.
      AppDelegate.onMain {
        if !markUserStopped { self.userStopped = false }
        done()
      }
    }
  }

  static func onMain(_ f: @escaping () -> Void) {
    CFRunLoopPerformBlock(CFRunLoopGetMain(), CFRunLoopMode.commonModes.rawValue, f)
    CFRunLoopWakeUp(CFRunLoopGetMain())
  }

  func restartServer() {
    crashTimes = []
    stopServer(markUserStopped: true) { self.userStopped = false; self.startServer() }
  }

  func listeningNodePids() -> [pid_t] {
    let out = run("/usr/sbin/lsof", ["-nP", "-tiTCP:\(port)", "-sTCP:LISTEN"])
    return out.split(separator: "\n").compactMap { Int32($0) }.filter {
      run("/bin/ps", ["-o", "comm=", "-p", "\($0)"]).contains("node")
    }
  }

  // MARK: status polling
  enum Probe { case current, outdated, none }

  func fetchStatus(_ done: @escaping (Probe, [String: Any]?) -> Void) {
    var req = URLRequest(url: URL(string: "http://127.0.0.1:\(port)/api/status")!)
    req.timeoutInterval = 1.5
    req.cachePolicy = .reloadIgnoringLocalCacheData
    URLSession.shared.dataTask(with: req) { data, resp, err in
      var kind = Probe.none
      var json: [String: Any]?
      if let http = resp as? HTTPURLResponse {
        if http.statusCode == 200, let d = data, let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any] {
          kind = .current; json = j
        } else { kind = .outdated }
      }
      DispatchQueue.main.async { done(kind, json) }
    }.resume()
  }

  func poll() {
    fetchStatus { kind, json in
      if self.quitting { return }
      switch kind {
      case .current, .outdated:
        self.status = json
        self.state = .running
        self.openPendingGUI()
      case .none:
        self.status = nil
        if self.child != nil {
          if self.state == .running { self.state = .starting }
        } else if !self.userStopped, case .running = self.state {
          // A server started elsewhere went away — run our own.
          self.startServer()
        }
      }
      self.updateIcon()
      if self.menuIsOpen { self.buildMenu() }
    }
  }

  func openPendingGUI() {
    if let mode = openWhenReady { openWhenReady = nil; openGUI(mode) }
  }

  // MARK: icon
  /// The app icon's design in one colour: an iPad in landscape with four square buttons and two faders. The
  /// buttons, the fader tracks and the caps are partly see-through, so they read lighter than the iPad's
  /// outline. Normally a template image, so macOS colours it to match the menu bar (it keeps the see-through
  /// parts). When an update is available it gets a red dot in the top-right corner, like an app badge; a
  /// template image can't hold a colour, so that version is drawn in the menu bar's own colour (white on a
  /// dark menu bar, black on a light one) and redrawn when the appearance changes.
  func makeMenuBarIcon(badge: Bool, dark: Bool) -> NSImage {
    let ink: NSColor = badge ? (dark ? .white : .black) : .black
    // Drawn top-down (flipped) in an 18 × 18 point box, the same numbers as the design's SVG.
    let img = NSImage(size: NSSize(width: 18, height: 18), flipped: true) { _ in
      func box(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ r: CGFloat, _ alpha: CGFloat) {
        ink.withAlphaComponent(alpha).setFill()
        NSBezierPath(roundedRect: NSRect(x: x, y: y, width: w, height: h), xRadius: r, yRadius: r).fill()
      }
      // the iPad's outline
      ink.setStroke()
      let frame = NSBezierPath(roundedRect: NSRect(x: 0.9, y: 2.9, width: 16.2, height: 12.2), xRadius: 2.45, yRadius: 2.45)
      frame.lineWidth = 1.5
      frame.stroke()
      // four square buttons
      for (x, y) in [(2.9, 5.3), (7.0, 5.3), (2.9, 9.4), (7.0, 9.4)] as [(CGFloat, CGFloat)] {
        box(x, y, 3.3, 3.3, 0.86, 0.45)
      }
      // two faders, as tall as the buttons: the track stops short of each cap, so nothing shows through it
      let top: CGFloat = 5.3, bottom: CGFloat = 12.7
      for (x, cap) in [(12.2, 10.335), (14.6, 8.115)] as [(CGFloat, CGFloat)] {
        let above = cap - 0.625 - 0.55, below = cap + 0.625 + 0.55
        box(x - 0.4, top, 0.8, above - top, 0.4, 0.3)           // the empty part of the track
        box(x - 0.4, below, 0.8, bottom - below, 0.4, 0.55)     // the filled part, below the cap
        box(x - 0.95, cap - 0.625, 1.9, 1.25, 0.625, 0.62)      // the cap
      }
      if badge {
        // Cut a gap around the dot so it stands apart from the outline underneath, then draw the dot.
        NSGraphicsContext.current?.compositingOperation = .clear
        NSBezierPath(ovalIn: NSRect(x: 11.4, y: -0.1, width: 7.4, height: 7.4)).fill()
        NSGraphicsContext.current?.compositingOperation = .sourceOver
        NSColor.systemRed.setFill()
        NSBezierPath(ovalIn: NSRect(x: 12.6, y: 1.1, width: 5.0, height: 5.0)).fill()
      }
      return true
    }
    img.isTemplate = !badge
    img.accessibilityDescription = badge ? "Booth Dashboard — update available" : "Booth Dashboard"
    return img
  }
  var iconKey = ""   // which icon is showing: "plain", "badge-dark" or "badge-light"

  /// The version an update is available to (shown as a badge on the icon), or nil.
  var availableUpdate: String? { state == .running ? status?["update"] as? String : nil }

  func updateIcon() {
    guard let button = statusItem?.button else { return }
    let badge = availableUpdate != nil
    let dark = button.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
    let key = badge ? (dark ? "badge-dark" : "badge-light") : "plain"
    if key != iconKey || button.image == nil {
      iconKey = key
      button.image = makeMenuBarIcon(badge: badge, dark: dark)
    }
    button.appearsDisabled = (state != .running)
    button.toolTip = "Booth Dashboard — " + stateText + (availableUpdate.map { " · update to \($0) available" } ?? "")
  }

  var stateText: String {
    switch state {
    case .starting: return "starting…"
    case .running: return "running"
    case .stopped: return "stopped"
    case .failed(let why): return why
    }
  }

  // MARK: menu
  var menuIsOpen = false
  func menuWillOpen(_ menu: NSMenu) { menuIsOpen = true }
  func menuDidClose(_ menu: NSMenu) { menuIsOpen = false }
  func menuNeedsUpdate(_ menu: NSMenu) { buildMenu() }

  func item(_ title: String, _ symbol: String? = nil, key: String = "", _ action: Selector? = nil, enabled: Bool = true) -> NSMenuItem {
    let it = NSMenuItem(title: title, action: action, keyEquivalent: key)
    it.target = self
    it.isEnabled = enabled && action != nil
    if let symbol { it.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil) }
    return it
  }

  func info(_ title: String, _ symbol: String? = nil, color: NSColor? = nil) -> NSMenuItem {
    let it = NSMenuItem(title: title, action: nil, keyEquivalent: "")
    it.isEnabled = false
    if let symbol, let img = NSImage(systemSymbolName: symbol, accessibilityDescription: nil) {
      if let color, let tinted = img.withSymbolConfiguration(.init(paletteColors: [color])) { it.image = tinted } else { it.image = img }
    }
    return it
  }

  var lanURLs: [String] {
    let ips = (status?["lanAddresses"] as? [String]) ?? []
    return ips.filter { !$0.hasPrefix("169.254.") }.map { "http://\($0):\(port)" }
  }

  func buildMenu() {
    menu.removeAllItems()
    let running = state == .running

    // Header
    let head = NSMenuItem(title: "", action: nil, keyEquivalent: "")
    head.isEnabled = false
    head.attributedTitle = NSAttributedString(string: "Booth Dashboard", attributes: [.font: NSFont.boldSystemFont(ofSize: 13)])
    menu.addItem(head)
    let dotColor: NSColor = { switch state { case .running: return .systemGreen; case .starting: return .systemYellow; case .stopped: return .systemGray; case .failed: return .systemRed } }()
    let uptime = (status?["uptime"] as? Int).map { " for " + duration($0) } ?? ""
    menu.addItem(info("Server " + stateText + (running ? uptime : ""), "circle.fill", color: dotColor))
    if running, let c = status?["companion"] as? [String: Any] {
      let ok = (c["ok"] as? Bool) ?? false
      let host = (c["host"] as? String) ?? "?"
      let cport = (c["port"] as? Int) ?? 8000
      menu.addItem(info(ok ? "Companion connected (\(host):\(cport))" : "Companion not reachable", "circle.fill", color: ok ? .systemGreen : .systemRed))
    }
    if running, let n = status?["clients"] as? Int {
      menu.addItem(info(n == 1 ? "1 screen connected" : "\(n) screens connected", "ipad.landscape"))
    }

    // iPad addresses
    if running {
      menu.addItem(.separator())
      let urls = lanURLs
      if urls.isEmpty {
        menu.addItem(info("No network connection — only this Mac can connect", "wifi.slash"))
      } else {
        menu.addItem(info("On the iPad, go to:"))
        for u in urls {
          let it = item(u, "doc.on.doc", #selector(copyURL(_:)))
          it.representedObject = u
          it.toolTip = "Click to copy"
          menu.addItem(it)
        }
        menu.addItem(item("Show QR Code for iPad…", "qrcode", #selector(showQR)))
      }
    }

    // Open
    menu.addItem(.separator())
    menu.addItem(item("Launch GUI (Editor)", "macwindow", key: "e", #selector(openEditor)))
    menu.addItem(item("Open Operate View", "hand.tap", key: "o", #selector(openOperate)))
    menu.addItem(item("Open in Default Browser", "safari", #selector(openInBrowser)))
    menu.addItem(item("Open Companion", "square.grid.3x3", #selector(openCompanion)))

    // Server
    menu.addItem(.separator())
    switch state {
    case .running, .starting:
      menu.addItem(item("Restart Server", "arrow.clockwise", key: "r", #selector(restartAction)))
      menu.addItem(item("Stop Server", "stop.circle", #selector(stopAction)))
    case .stopped, .failed:
      menu.addItem(item("Start Server", "play.circle", key: "r", #selector(startAction)))
    }
    menu.addItem(item("Show Log", "doc.text", key: "l", #selector(showLog)))
    menu.addItem(item("Show Data Folder", "folder", #selector(showData)))
    if companionModuleURL != nil { menu.addItem(item("Save Companion Module…", "puzzlepiece.extension", #selector(saveCompanionModule))) }

    // Updates (Settings → Updates in the editor)
    menu.addItem(.separator())
    if running, let v = status?["update"] as? String {
      menu.addItem(item("Update to \(v) Available…", "arrow.down.circle.fill", #selector(checkForUpdates)))
    }
    menu.addItem(item("Check for Updates…", "arrow.triangle.2.circlepath", #selector(checkForUpdates)))
    if running, let v = status?["version"] as? String { menu.addItem(info("Version \(v)")) }

    // Options
    menu.addItem(.separator())
    let login = item("Launch at Login", nil, #selector(toggleLogin))
    login.state = FileManager.default.fileExists(atPath: launchAgentURL.path) ? .on : .off
    menu.addItem(login)
    let openStart = item("Open Editor When App Starts", nil, #selector(toggleOpenOnStart))
    openStart.state = defaults.bool(forKey: "openOnStart") ? .on : .off
    menu.addItem(openStart)

    menu.addItem(.separator())
    menu.addItem(item("Quit Booth Dashboard", "power", key: "q", #selector(quitAction)))
  }

  // MARK: actions
  @objc func copyURL(_ sender: NSMenuItem) {
    guard let u = sender.representedObject as? String else { return }
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(u, forType: .string)
  }

  @objc func openEditor() { openGUI("edit") }
  @objc func checkForUpdates() { openGUI("edit&settings=updates") }
  @objc func openOperate() { openGUI("operate") }

  @objc func openInBrowser() {
    ensureRunning { NSWorkspace.shared.open(URL(string: "http://localhost:\(self.port)/")!) }
  }

  @objc func openCompanion() {
    let c = status?["companion"] as? [String: Any]
    let host = (c?["host"] as? String) ?? "127.0.0.1"
    let cport = (c?["port"] as? Int) ?? 8000
    NSWorkspace.shared.open(URL(string: "http://\(host):\(cport)/")!)
  }

  /// Opens the dashboard in its own app-style Chrome window (falls back to the default browser).
  func openGUI(_ mode: String) {
    ensureRunning {
      let url = "http://localhost:\(self.port)/?mode=\(mode)"
      if FileManager.default.fileExists(atPath: "/Applications/Google Chrome.app") {
        _ = self.run("/usr/bin/open", ["-na", "Google Chrome", "--args", "--app=\(url)", "--window-size=1500,950"], wait: false)
      } else {
        NSWorkspace.shared.open(URL(string: url)!)
      }
    }
  }

  func ensureRunning(_ then: @escaping () -> Void) {
    if state == .running { then(); return }
    if child == nil { crashTimes = []; startServer() }
    // Wait (up to ~10 s) for the server to answer.
    var tries = 0
    func check() {
      fetchStatus { kind, json in
        if kind != .none { self.status = json; self.state = .running; self.updateIcon(); then(); return }
        tries += 1
        if tries < 40 { DispatchQueue.main.asyncAfter(deadline: .now() + 0.25, execute: check) }
        else { self.alert("Booth Dashboard didn't start", "Choose Show Log in the menu bar to see what went wrong.") }
      }
    }
    check()
  }

  @objc func restartAction() { restartServer() }
  @objc func stopAction() { stopServer(markUserStopped: true) }
  @objc func startAction() { crashTimes = []; startServer() }

  @objc func showLog() {
    if !FileManager.default.fileExists(atPath: logURL.path) { FileManager.default.createFile(atPath: logURL.path, contents: nil) }
    _ = run("/usr/bin/open", ["-a", "Console", logURL.path], wait: false)
  }

  @objc func showData() {
    try? FileManager.default.createDirectory(at: dataDir, withIntermediateDirectories: true)
    NSWorkspace.shared.open(dataDir)
  }

  /// The Companion module package the standalone app carries (Contents/Resources/companion-module/*.tgz).
  var companionModuleURL: URL? {
    let folder = Bundle.main.bundleURL.appendingPathComponent("Contents/Resources/companion-module")
    let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
    return files.first { $0.pathExtension == "tgz" }
  }

  /// Saves a copy of the Companion module so it can be imported into Companion (Modules → Import module package).
  @objc func saveCompanionModule() {
    guard let src = companionModuleURL else { return }
    NSApp.activate(ignoringOtherApps: true)
    let panel = NSSavePanel()
    panel.nameFieldStringValue = src.lastPathComponent
    panel.message = "Save the Booth Dashboard module, then import it in Companion."
    guard panel.runModal() == .OK, let dest = panel.url else { return }
    let fm = FileManager.default
    try? fm.removeItem(at: dest)
    do {
      try fm.copyItem(at: src, to: dest)
      NSWorkspace.shared.activateFileViewerSelecting([dest])
    } catch { alert("Couldn't save the Companion module", error.localizedDescription) }
  }

  @objc func toggleLogin() {
    let fm = FileManager.default
    if fm.fileExists(atPath: launchAgentURL.path) {
      try? fm.removeItem(at: launchAgentURL)
      return
    }
    let plist: [String: Any] = [
      "Label": bundleID,
      "ProgramArguments": ["/usr/bin/open", "-a", Bundle.main.bundlePath, "--args", "--background"],
      "RunAtLoad": true,
    ]
    do {
      try fm.createDirectory(at: launchAgentURL.deletingLastPathComponent(), withIntermediateDirectories: true)
      let data = try PropertyListSerialization.data(fromPropertyList: plist, format: .xml, options: 0)
      try data.write(to: launchAgentURL)
    } catch {
      alert("Couldn't turn on Launch at Login", error.localizedDescription)
    }
  }

  @objc func toggleOpenOnStart() {
    defaults.set(!defaults.bool(forKey: "openOnStart"), forKey: "openOnStart")
  }

  @objc func quitAction() { NSApp.terminate(nil) }

  // MARK: QR code window
  @objc func showQR() {
    let urls = lanURLs
    guard !urls.isEmpty else { return }
    if qrWindow == nil {
      let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 340, height: 430), styleMask: [.titled, .closable], backing: .buffered, defer: false)
      w.title = "Open on iPad"
      w.isReleasedWhenClosed = false
      w.level = .floating
      let image = NSImageView()
      image.imageScaling = .scaleProportionallyUpOrDown
      image.translatesAutoresizingMaskIntoConstraints = false
      image.widthAnchor.constraint(equalToConstant: 260).isActive = true
      image.heightAnchor.constraint(equalToConstant: 260).isActive = true
      let label = NSTextField(labelWithString: "")
      label.font = .monospacedSystemFont(ofSize: 15, weight: .medium)
      label.isSelectable = true
      let popup = NSPopUpButton()
      popup.target = self; popup.action = #selector(qrPicked)
      let hint = NSTextField(wrappingLabelWithString: "Point the iPad's camera at this code, then tap the link. In Safari, use Share → Add to Home Screen to make it a full-screen app.")
      hint.font = .systemFont(ofSize: 12)
      hint.textColor = .secondaryLabelColor
      hint.alignment = .center
      hint.preferredMaxLayoutWidth = 290
      let stack = NSStackView(views: [popup, image, label, hint])
      stack.orientation = .vertical
      stack.alignment = .centerX
      stack.spacing = 12
      stack.edgeInsets = NSEdgeInsets(top: 18, left: 20, bottom: 20, right: 20)
      w.contentView = stack
      qrWindow = w; qrPopup = popup; qrImageView = image; qrLabel = label
    }
    qrPopup?.removeAllItems()
    qrPopup?.addItems(withTitles: urls)
    qrPopup?.isHidden = urls.count < 2
    showQRFor(urls[0])
    qrWindow?.center()
    NSApp.activate(ignoringOtherApps: true)
    qrWindow?.makeKeyAndOrderFront(nil)
  }

  @objc func qrPicked() { if let t = qrPopup?.titleOfSelectedItem { showQRFor(t) } }

  func showQRFor(_ url: String) {
    qrLabel?.stringValue = url
    qrImageView?.image = qrImage(url + "/?mode=operate", side: 520)
  }

  func qrImage(_ text: String, side: CGFloat) -> NSImage? {
    guard let f = CIFilter(name: "CIQRCodeGenerator") else { return nil }
    f.setValue(text.data(using: .utf8), forKey: "inputMessage")
    f.setValue("M", forKey: "inputCorrectionLevel")
    guard let out = f.outputImage else { return nil }
    let k = floor(side / out.extent.width)
    let scaled = out.transformed(by: CGAffineTransform(scaleX: k, y: k))
    guard let cg = CIContext().createCGImage(scaled, from: scaled.extent) else { return nil }
    return NSImage(cgImage: cg, size: NSSize(width: scaled.extent.width, height: scaled.extent.height))
  }

  // MARK: helpers
  @discardableResult
  func run(_ path: String, _ args: [String], wait: Bool = true) -> String {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: path)
    p.arguments = args
    let pipe = Pipe()
    p.standardOutput = pipe
    p.standardError = FileHandle.nullDevice
    do { try p.run() } catch { return "" }
    if !wait { return "" }
    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    p.waitUntilExit()
    return String(data: data, encoding: .utf8) ?? ""
  }

  func duration(_ s: Int) -> String {
    if s < 60 { return "\(s)s" }
    if s < 3600 { return "\(s / 60)m" }
    if s < 86400 { return "\(s / 3600)h \((s % 3600) / 60)m" }
    return "\(s / 86400)d \((s % 86400) / 3600)h"
  }

  func alert(_ title: String, _ text: String) {
    NSApp.activate(ignoringOtherApps: true)
    let a = NSAlert()
    a.messageText = title
    a.informativeText = text
    a.runModal()
  }
}

let app = NSApplication.shared
let delegate = AppDelegate()
// `kill` / shutdown: quit properly so the server is stopped too.
signal(SIGTERM, SIG_IGN)
let termSource = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
termSource.setEventHandler { NSApp.terminate(nil) }
termSource.resume()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
