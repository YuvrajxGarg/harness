// Reads an app's buttons, fields and menus through macOS Accessibility and works them directly,
// without the mouse, the keyboard or bringing the app to the front.
//
// One JSON request per line on stdin, one JSON answer per line on stdout; ends when stdin closes.
//   {"id":1,"method":"read","app":"Notes","window":"...","part":"window"|"menus"}
//   {"id":2,"method":"act","view":"v1","control":4,"action":"press","text":"..."}
//   {"id":3,"method":"finish","view":"v1"}   drops every view of that app and reads it again
//   {"id":4,"method":"screen"}               windows front to back, and the user's last input
// Consumed by apps/server/src/computerUse/macControls.ts.
//
// The design (actions tied to an observed view, refused once it is outdated) follows the macOS
// semantic provider of NVIDIA NOCA, https://github.com/NVIDIA/NOCA. No NOCA code is used.

import AppKit
import ApplicationServices
import Foundation

private struct Failure: Error {
  let code: String
  let message: String
}

private func stale(_ why: String) -> Failure { Failure(code: "stale", message: why) }

private let maxNodes = 1500
private let maxDepth = 60
private let readSeconds = 4.0
private let maxText = 300
/// A view older than this is compared with the app again before it is acted on.
private let trustSeconds = 120.0
/// macOS dates input up to half a second too early.
private let inputClockError = 0.6
private let maxViews = 8
/// How much of a list row identifies it.
private let contextNodes = 40

// MARK: - Accessibility calls

private func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
  var value: CFTypeRef?
  return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
}

private func asElement(_ value: CFTypeRef?) -> AXUIElement? {
  guard let value, CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
  return (value as! AXUIElement)
}

private func asElements(_ value: CFTypeRef?) -> [AXUIElement] {
  (value as? [AnyObject] ?? []).compactMap { asElement($0) }
}

private func clean(_ text: String) -> String {
  let flat = text.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
  return flat.count > maxText ? String(flat.prefix(maxText)) + "…" : flat
}

private func asText(_ value: CFTypeRef?) -> String {
  guard let value else { return "" }
  if let text = value as? String { return clean(text) }
  if CFGetTypeID(value) == CFBooleanGetTypeID() {
    return CFBooleanGetValue((value as! CFBoolean)) ? "1" : "0"
  }
  if let number = value as? NSNumber { return number.stringValue }
  return ""
}

private func isSettable(_ element: AXUIElement, _ name: String) -> Bool {
  var settable: DarwinBoolean = false
  return AXUIElementIsAttributeSettable(element, name as CFString, &settable) == .success
    && settable.boolValue
}

// MARK: - One control

private let batch = [
  "AXRole", "AXSubrole", "AXIdentifier", "AXTitle", "AXDescription", "AXValue",
  "AXPlaceholderValue", "AXHelp", "AXEnabled", "AXFocused", "AXSelected", "AXTitleUIElement",
  "AXChildren", "AXVisibleRows", "AXVisibleChildren", "AXExpanded", "AXDisclosing",
  "AXProtectedContent",
]
private let toggles: Set<String> = [
  "AXCheckBox", "AXRadioButton", "AXPopUpButton", "AXDisclosureTriangle", "AXMenuButton",
]
private let textInputs: Set<String> = ["AXTextField", "AXTextArea", "AXComboBox"]

private struct Facts {
  let role: String
  let subrole: String
  let identifier: String
  let name: String
  let value: String
  let enabled: Bool
  let focused: Bool
  let selected: Bool
  let expanded: Bool?
  let protected: Bool
  let children: [AXUIElement]

  /// What must still be true for a later action to mean the same thing. A toggle's value counts:
  /// pressing one that already changed would undo it.
  var fingerprint: String {
    [role, subrole, identifier, name, toggles.contains(role) ? value : ""]
      .joined(separator: "\u{1F}")
  }
  /// What the user may have set here. Sliders and progress bars are left out: they move by themselves.
  var choice: String {
    (toggles.contains(role) || textInputs.contains(role) ? value : "") + (selected ? "*" : "")
  }
  var text: String { role == "AXStaticText" ? (value.isEmpty ? name : value) : name }
}

private func facts(_ element: AXUIElement) throws -> Facts {
  var raw: CFArray?
  let error = AXUIElementCopyMultipleAttributeValues(
    element, batch as CFArray, AXCopyMultipleAttributeOptions(), &raw)
  guard error == .success, let values = raw as? [AnyObject], values.count == batch.count else {
    if error == .apiDisabled { throw notAllowed }
    throw stale("That control is no longer there.")
  }
  // Attributes a control lacks come back as an AXValue holding an error.
  func get(_ name: String) -> CFTypeRef? {
    let value = values[batch.firstIndex(of: name)!]
    let type = CFGetTypeID(value)
    return type == AXValueGetTypeID() || type == CFNullGetTypeID() ? nil : value
  }
  let role = asText(get("AXRole"))
  let subrole = asText(get("AXSubrole"))
  let protected =
    role == "AXSecureTextField" || subrole == "AXSecureTextField"
    || asText(get("AXProtectedContent")) == "1"
  var name = asText(get("AXTitle"))
  if name.isEmpty { name = asText(get("AXDescription")) }
  if name.isEmpty, let label = asElement(get("AXTitleUIElement")) {
    name = asText(attribute(label, "AXValue"))
    if name.isEmpty { name = asText(attribute(label, "AXTitle")) }
  }
  if name.isEmpty { name = asText(get("AXPlaceholderValue")) }
  if name.isEmpty { name = asText(get("AXHelp")) }

  // Long lists report every row; only the visible ones are cheap, and on screen.
  var children = asElements(get("AXChildren"))
  if role == "AXTable" || role == "AXOutline" {
    let rows = asElements(get("AXVisibleRows"))
    if !rows.isEmpty { children = rows }
  } else if role == "AXList" {
    let visible = asElements(get("AXVisibleChildren"))
    if !visible.isEmpty { children = visible }
  }
  let expanded = get("AXExpanded") ?? get("AXDisclosing")
  return Facts(
    role: role, subrole: subrole, identifier: asText(get("AXIdentifier")), name: name,
    value: protected ? "" : asText(get("AXValue")),
    enabled: get("AXEnabled") == nil || asText(get("AXEnabled")) == "1",
    focused: asText(get("AXFocused")) == "1", selected: asText(get("AXSelected")) == "1",
    expanded: expanded.map { asText($0) == "1" }, protected: protected, children: children)
}

private let nativeActions: [(name: String, native: String)] = [
  ("press", "AXPress"), ("press", "AXPick"), ("confirm", "AXConfirm"), ("open", "AXOpen"),
  ("menu", "AXShowMenu"), ("increment", "AXIncrement"), ("decrement", "AXDecrement"),
  ("scroll_to", "AXScrollToVisible"),
]

private func nativeNames(_ element: AXUIElement) -> [String] {
  var names: CFArray?
  guard AXUIElementCopyActionNames(element, &names) == .success else { return [] }
  return names as? [String] ?? []
}

private func actions(_ element: AXUIElement, _ facts: Facts) -> [String] {
  if facts.role == "AXStaticText" { return [] }
  let native = nativeNames(element)
  var result: [String] = []
  for action in nativeActions where native.contains(action.native) && !result.contains(action.name) {
    result.append(action.name)
  }
  if textInputs.contains(facts.role) {
    if !facts.protected && isSettable(element, "AXValue") { result.append("set_text") }
    if isSettable(element, "AXFocused") { result.append("focus") }
  } else if facts.role == "AXSlider" && isSettable(element, "AXValue") {
    result.append("set_value")
  }
  if facts.role == "AXRow" || facts.role == "AXCell", isSettable(element, "AXSelected") {
    result.append("select")
  }
  if facts.expanded != nil,
    isSettable(element, "AXExpanded") || isSettable(element, "AXDisclosing")
  {
    result.append(facts.expanded == true ? "collapse" : "expand")
  }
  return result
}

// MARK: - Reading an app

private struct Node {
  let element: AXUIElement
  let parent: Int
  let facts: Facts
  /// The list row this control sits in, itself included, or -1.
  let row: Int
  var end: Int
}

private struct Walk {
  var nodes: [Node] = []
  var cut = false

  func text(from index: Int) -> String {
    nodes[index..<min(nodes[index].end, index + contextNodes)]
      .map { $0.facts.text }.joined(separator: "\u{1F}")
  }
  var digest: String {
    nodes.map { [$0.facts.role, $0.facts.text, $0.facts.choice].joined(separator: "\u{1F}") }
      .joined(separator: "\u{1E}")
  }
}

private func walk(
  _ roots: [AXUIElement], limit: Int = maxNodes, seconds: Double = readSeconds
) throws -> Walk {
  var result = Walk()
  let deadline = Date().addingTimeInterval(seconds)
  func visit(_ element: AXUIElement, parent: Int, row: Int, depth: Int) throws {
    if result.nodes.count >= limit || depth > maxDepth || Date() > deadline {
      result.cut = true
      return
    }
    let found: Facts
    do {
      found = try facts(element)
    } catch let failure as Failure where failure.code == "stale" {
      // It went away, or did not answer, while the app was being read.
      return
    }
    let index = result.nodes.count
    let ownRow = found.role == "AXRow" ? index : row
    result.nodes.append(
      Node(element: element, parent: parent, facts: found, row: ownRow, end: index + 1))
    for child in found.children {
      try visit(child, parent: index, row: ownRow, depth: depth + 1)
    }
    result.nodes[index].end = result.nodes.count
  }
  for root in roots { try visit(root, parent: -1, row: -1, depth: 0) }
  return result
}

/// The text that tells this control from its twins: its row's, or its own contents when unnamed.
private func contextRoot(_ nodes: [Node], _ index: Int) -> Int? {
  if nodes[index].row >= 0 { return nodes[index].row }
  return nodes[index].facts.name.isEmpty ? index : nil
}

private struct View {
  let id: String
  let app: NSRunningApplication
  let part: String
  let roots: [AXUIElement]
  let walk: Walk
  var at: Date
}

private let notAllowed = Failure(
  code: "not_allowed",
  message:
    "macOS has not allowed Accessibility for VZN. Ask the user to switch it on in System Settings > Privacy & Security > Accessibility."
)

private final class Controls {
  private var views: [View] = []
  private var nextView = 1
  /// When each app was last the front one, for apps that no longer are.
  private var leftFront: [pid_t: Date] = [:]
  /// Electron apps this process switched accessibility on for.
  private var switchedOn: [pid_t: AXUIElement] = [:]
  private let hosts = hostProcesses()

  init() {
    // The system-wide element sets the time limit for every app.
    AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 2)
    NSWorkspace.shared.notificationCenter.addObserver(
      forName: NSWorkspace.didDeactivateApplicationNotification, object: nil, queue: .main
    ) { [weak self] note in
      let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
      if let app { self?.leftFront[app.processIdentifier] = Date() }
    }
  }

  func close() {
    for app in switchedOn.values {
      AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanFalse)
    }
  }

  func answer(_ request: [String: Any]) throws -> [String: Any] {
    let method = request["method"] as? String
    if method == "screen" { return screen() }
    guard AXIsProcessTrusted() else { throw notAllowed }
    switch method {
    case "read":
      return try read(
        app: try findApp(request["app"] as? String), window: request["window"] as? String,
        part: request["part"] as? String == "menus" ? "menus" : "window")
    case "act":
      return try act(request)
    case "finish":
      let view = try find(request["view"] as? String)
      views.removeAll { $0.app.processIdentifier == view.app.processIdentifier }
      let same = view.part == "window" ? view.roots.first : nil
      return try read(app: view.app, window: nil, part: "window", same: same)
    default:
      throw Failure(code: "usage", message: "Unknown method.")
    }
  }

  // MARK: Apps

  private func isOwn(_ app: NSRunningApplication) -> Bool {
    hosts.pids.contains(app.processIdentifier)
      || app.bundleIdentifier.map { hosts.bundles.contains($0) } == true
  }

  /// Agents must not press their own approval, nor answer a system permission prompt.
  private func isAllowed(_ app: NSRunningApplication) -> Bool {
    if isOwn(app) || app.isTerminated { return false }
    switch app.activationPolicy {
    case .regular: return true
    case .accessory: return app.bundleIdentifier?.hasPrefix("com.apple.") == false
    default: return false
    }
  }

  private func findApp(_ name: String?) throws -> NSRunningApplication {
    guard let name = name?.trimmingCharacters(in: .whitespaces).lowercased(), !name.isEmpty else {
      guard let front = NSWorkspace.shared.frontmostApplication, isAllowed(front) else {
        throw Failure(code: "no_app", message: "Say which app: the front one cannot be read.")
      }
      return front
    }
    let running = NSWorkspace.shared.runningApplications
    func names(_ app: NSRunningApplication) -> [String] {
      [
        app.localizedName, app.bundleIdentifier,
        app.bundleURL?.deletingPathExtension().lastPathComponent,
      ].compactMap { $0?.lowercased() }
    }
    let tests: [(String) -> Bool] = [
      { $0 == name }, { $0.hasPrefix(name) }, { $0.contains(name) },
    ]
    for test in tests {
      let matches = running.filter { names($0).contains(where: test) }
      if let app = matches.first(where: isAllowed) { return app }
      if matches.contains(where: isOwn) {
        throw Failure(code: "own_app", message: "VZN does not let an agent work VZN itself.")
      }
    }
    let open = running.filter { isAllowed($0) && $0.activationPolicy == .regular }
      .compactMap { $0.localizedName }.sorted().joined(separator: ", ")
    throw Failure(code: "no_app", message: "No running app matches \"\(name)\". Running: \(open).")
  }

  // MARK: Reading

  private func openWindows(_ app: AXUIElement) -> [AXUIElement] {
    let listed = asElements(attribute(app, "AXWindows"))
    guard let focused = asElement(attribute(app, "AXFocusedWindow")),
      !listed.contains(where: { CFEqual($0, focused) })
    else { return listed }
    return listed + [focused]
  }

  private func isModal(_ window: AXUIElement) -> Bool { asText(attribute(window, "AXModal")) == "1" }

  /// `same` is the window to stay on, unless it closed or a dialog now waits for an answer.
  private func roots(
    _ app: NSRunningApplication, window: String?, part: String, same: AXUIElement?
  ) throws -> (roots: [AXUIElement], title: String, others: [String]) {
    let element = AXUIElementCreateApplication(app.processIdentifier)
    // Electron builds its accessibility tree only once this is set; other apps refuse it.
    if switchedOn[app.processIdentifier] == nil,
      AXUIElementSetAttributeValue(element, "AXManualAccessibility" as CFString, kCFBooleanTrue)
        == .success
    {
      switchedOn[app.processIdentifier] = element
      Thread.sleep(forTimeInterval: 1)
    }
    if part == "menus" {
      guard let bar = asElement(attribute(element, "AXMenuBar")) else {
        throw Failure(code: "no_window", message: "This app has no menu bar.")
      }
      // The first menu is the Apple menu: sleep, shut down, log out.
      return (Array(asElements(attribute(bar, "AXChildren")).dropFirst()), "", [])
    }
    let windows = openWindows(element)
    func title(_ window: AXUIElement) -> String {
      let title = asText(attribute(window, "AXTitle"))
      return title.isEmpty && isModal(window) ? "Untitled dialog" : title
    }
    var chosen: AXUIElement?
    if let window, !window.isEmpty {
      chosen = windows.first { title($0).localizedCaseInsensitiveContains(window) }
      if chosen == nil {
        let titles = windows.map { "\"\(title($0))\"" }.joined(separator: ", ")
        throw Failure(
          code: "no_window", message: "No window title contains \"\(window)\". Open: \(titles).")
      }
    } else {
      chosen =
        windows.first(where: isModal)
        ?? same.flatMap { same in windows.first { CFEqual($0, same) } }
        ?? asElement(attribute(element, "AXFocusedWindow"))
        ?? asElement(attribute(element, "AXMainWindow")) ?? windows.first
    }
    let menus = asElements(attribute(element, "AXChildren")).filter {
      asText(attribute($0, "AXRole")) == "AXMenu"
    }
    guard let chosen else {
      throw Failure(
        code: "no_window",
        message: "This app has no window on the current desktop. Open one with the apps tool.")
    }
    let others = windows.filter { !CFEqual($0, chosen) }.map(title).filter { !$0.isEmpty }
    return ([chosen] + menus, title(chosen), others)
  }

  private func read(
    app: NSRunningApplication, window: String?, part: String, same: AXUIElement? = nil
  ) throws -> [String: Any] {
    guard isAllowed(app) else { throw Failure(code: "no_app", message: "That app has quit.") }
    let at = Date()
    let target = try roots(app, window: window, part: part, same: same)
    let found = try walk(target.roots)
    guard !found.nodes.isEmpty else {
      throw Failure(code: "no_answer", message: "The app did not answer. It may be busy.")
    }
    let view = View(
      id: "v\(nextView)", app: app, part: part, roots: target.roots, walk: found, at: at)
    nextView += 1
    views.removeAll {
      $0.app.processIdentifier == app.processIdentifier && $0.part == part
    }
    views.append(view)
    if views.count > maxViews { views.removeFirst() }
    return [
      "view": view.id,
      "app": app.localizedName ?? app.bundleIdentifier ?? "",
      "front": NSWorkspace.shared.frontmostApplication?.processIdentifier == app.processIdentifier,
      "window": target.title,
      "otherWindows": target.others,
      "cut": found.cut,
      "nodes": found.nodes.map(describe),
    ]
  }

  private func describe(_ node: Node) -> [String: Any] {
    let facts = node.facts
    var result: [String: Any] = ["parent": node.parent, "role": facts.role]
    if !facts.subrole.isEmpty { result["subrole"] = facts.subrole }
    if !facts.name.isEmpty { result["name"] = facts.name }
    if !facts.value.isEmpty { result["value"] = facts.value }
    if !facts.enabled { result["disabled"] = true }
    if facts.focused { result["focused"] = true }
    if facts.selected { result["selected"] = true }
    if facts.protected { result["protected"] = true }
    let actions = actions(node.element, facts)
    if !actions.isEmpty { result["actions"] = actions }
    return result
  }

  // MARK: Acting

  private func find(_ id: String?) throws -> View {
    guard let view = views.first(where: { $0.id == id }) else {
      throw stale("View \(id ?? "?") has been replaced or used.")
    }
    return view
  }

  /// True when the user clicked, scrolled or typed in this app after `since`.
  private func userTouched(_ app: NSRunningApplication, since: Date) -> Bool {
    guard lastUserInput() > since.addingTimeInterval(-inputClockError) else { return false }
    let pid = app.processIdentifier
    if NSWorkspace.shared.frontmostApplication?.processIdentifier == pid { return true }
    return (leftFront[pid] ?? .distantPast) > since
  }

  private func act(_ request: [String: Any]) throws -> [String: Any] {
    let view = try find(request["view"] as? String)
    guard isAllowed(view.app) else { throw stale("That app has quit.") }
    let nodes = view.walk.nodes
    guard let index = request["control"] as? Int, nodes.indices.contains(index) else {
      throw Failure(code: "usage", message: "View \(view.id) has no such control.")
    }
    // Apps keep closed windows around, and their buttons still answer.
    if view.part == "window", let window = view.roots.first {
      let app = AXUIElementCreateApplication(view.app.processIdentifier)
      guard openWindows(app).contains(where: { CFEqual($0, window) }) else {
        throw stale("Its window has closed.")
      }
    }
    let checked = Date()
    if checked.timeIntervalSince(view.at) > trustSeconds
      || userTouched(view.app, since: view.at)
    {
      guard try walk(view.roots).digest == view.walk.digest else {
        throw stale("\(view.app.localizedName ?? "The app") changed since you read it.")
      }
      if let position = views.firstIndex(where: { $0.id == view.id }) {
        views[position].at = checked
      }
    }
    let node = nodes[index]
    let now = try facts(node.element)
    guard now.fingerprint == node.facts.fingerprint else {
      throw stale("That control is not what it was when you read it.")
    }
    if let root = contextRoot(nodes, index) {
      let current = try walk([nodes[root].element], limit: contextNodes)
      guard !current.nodes.isEmpty, current.text(from: 0) == view.walk.text(from: root) else {
        throw stale("What that control belongs to changed since you read it.")
      }
    }
    let action = request["action"] as? String ?? "press"
    if now.protected && action != "focus" {
      throw Failure(
        code: "protected", message: "That is a password field. Ask the user to fill it in.")
    }
    guard now.enabled else {
      throw Failure(code: "disabled", message: "That control is disabled right now.")
    }
    return try perform(action, on: node.element, now, text: request["text"] as? String)
  }

  private func perform(
    _ action: String, on element: AXUIElement, _ now: Facts, text: String?
  ) throws -> [String: Any] {
    let available = actions(element, now)
    guard available.contains(action) else {
      throw Failure(
        code: "unsupported",
        message: "It cannot \(action). It can: \(available.joined(separator: ", ")).")
    }
    func set(_ name: String, _ value: CFTypeRef) throws -> [String: Any] {
      try outcome(AXUIElementSetAttributeValue(element, name as CFString, value))
    }
    switch action {
    case "set_text":
      guard let text else { throw Failure(code: "usage", message: "set_text needs text.") }
      let result = try set("AXValue", text as CFString)
      // Some apps say yes and ignore it.
      Thread.sleep(forTimeInterval: 0.05)
      guard let kept = attribute(element, "AXValue") as? String,
        clean(kept) == clean(text)
      else {
        throw Failure(
          code: "not_taken",
          message: "The field did not keep the text. Click it and type with the computer tool.")
      }
      return result
    case "set_value":
      guard let number = text.flatMap(Double.init) else {
        throw Failure(code: "usage", message: "set_value needs a number in text.")
      }
      return try set("AXValue", NSNumber(value: number))
    case "focus":
      return try set("AXFocused", kCFBooleanTrue)
    case "select":
      return try set("AXSelected", kCFBooleanTrue)
    case "expand", "collapse":
      let name = isSettable(element, "AXExpanded") ? "AXExpanded" : "AXDisclosing"
      return try set(name, action == "expand" ? kCFBooleanTrue : kCFBooleanFalse)
    default:
      let native = nativeNames(element)
      let match = nativeActions.first { $0.name == action && native.contains($0.native) }
      guard let match else {
        throw Failure(code: "unsupported", message: "It can no longer \(action).")
      }
      return try outcome(AXUIElementPerformAction(element, match.native as CFString))
    }
  }

  private func outcome(_ error: AXError) throws -> [String: Any] {
    switch error {
    case .success: return ["confirmed": true]
    // A press that opens a dialog often answers only when the dialog closes.
    case .cannotComplete: return ["confirmed": false]
    case .apiDisabled: throw notAllowed
    case .invalidUIElement: throw stale("That control is no longer there.")
    default:
      throw Failure(code: "refused", message: "The app refused it (error \(error.rawValue)).")
    }
  }

  // MARK: The screen

  private func screen() -> [String: Any] {
    let all =
      CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
      as? [[String: Any]] ?? []
    let main = CGDisplayBounds(CGMainDisplayID())
    let windows = all.compactMap { info -> [String: Any]? in
      guard let id = info[kCGWindowNumber as String] as? Int,
        let pid = info[kCGWindowOwnerPID as String] as? Int,
        let dictionary = info[kCGWindowBounds as String] as? NSDictionary,
        let bounds = CGRect(dictionaryRepresentation: dictionary)
      else { return nil }
      let layer = info[kCGWindowLayer as String] as? Int ?? 0
      let alpha = info[kCGWindowAlpha as String] as? Double ?? 1
      // Windows hidden from screenshots, such as VZN's own glow and Stop button.
      let hidden = info[kCGWindowSharingState as String] as? Int == 0
      // The pointer is a window too, and the Dock keeps a clear one over the whole display.
      let system = info[kCGWindowOwnerName as String] as? String == "Window Server"
      if hidden || system || alpha == 0 || (layer > 0 && bounds.contains(main)) { return nil }
      return [
        "id": id, "pid": pid, "x": bounds.minX, "y": bounds.minY, "width": bounds.width,
        "height": bounds.height,
      ]
    }
    return [
      "windows": windows,
      "frontPid": Int(NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0),
      "lastInputAt": (lastUserInput().timeIntervalSince1970 * 1000).rounded(),
    ]
  }
}

/// Mouse moves do not count: the user may reach for another window while an agent works.
private func lastUserInput() -> Date {
  let kinds: [CGEventType] = [.keyDown, .leftMouseDown, .rightMouseDown, .scrollWheel]
  let seconds = kinds.map {
    CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: $0)
  }.min()
  return Date().addingTimeInterval(-(seconds ?? .greatestFiniteMagnitude))
}

/// The processes that started this one, VZN among them.
private func hostProcesses() -> (pids: Set<pid_t>, bundles: Set<String>) {
  var pids: Set<pid_t> = [getpid()]
  var pid = getppid()
  while pid > 1, !pids.contains(pid) {
    pids.insert(pid)
    var info = proc_bsdinfo()
    let size = Int32(MemoryLayout<proc_bsdinfo>.size)
    guard proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size else { break }
    pid = pid_t(info.pbi_ppid)
  }
  let bundles = pids.compactMap { NSRunningApplication(processIdentifier: $0)?.bundleIdentifier }
  return (pids, Set(bundles))
}

@main
struct MacControls {
  static func main() {
    let controls = Controls()
    Thread.detachNewThread {
      while let line = readLine() {
        // Handled on the main thread, whose run loop keeps the front app up to date.
        DispatchQueue.main.async { respond(controls, line) }
      }
      DispatchQueue.main.async {
        controls.close()
        exit(0)
      }
    }
    RunLoop.main.run()
  }

  private static func respond(_ controls: Controls, _ line: String) {
    guard let request = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any]
    else { return }
    var reply: [String: Any] = ["id": request["id"] ?? 0]
    do {
      reply["result"] = try controls.answer(request)
    } catch let failure as Failure {
      reply["error"] = ["code": failure.code, "message": failure.message]
    } catch {
      reply["error"] = ["code": "failed", "message": error.localizedDescription]
    }
    guard let data = try? JSONSerialization.data(withJSONObject: reply) else { return }
    FileHandle.standardOutput.write(data + Data("\n".utf8))
  }
}
