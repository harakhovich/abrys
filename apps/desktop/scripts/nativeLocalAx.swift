// Minimal macOS Accessibility driver for the opt-in native local model check.
// It reads one JSON command per line from stdin and writes one JSON response.
import ApplicationServices
import AppKit
import Foundation

guard CommandLine.arguments.count == 2, let pidValue = pid_t(CommandLine.arguments[1]) else {
    FileHandle.standardError.write(Data("usage: nativeLocalAx <pid>\n".utf8))
    exit(2)
}
let pid: pid_t = pidValue
let app = AXUIElementCreateApplication(pid)
var prepared = false

func attr(_ element: AXUIElement, _ name: String) -> AnyObject? {
    var value: CFTypeRef?
    let error = AXUIElementCopyAttributeValue(element, name as CFString, &value)
    return error == .success ? value : nil
}

func stringAttr(_ element: AXUIElement, _ name: String) -> String {
    guard let value = attr(element, name) else { return "" }
    if let text = value as? String { return text }
    if let number = value as? NSNumber { return number.stringValue }
    return ""
}

func activateApp() {
    guard let running = NSRunningApplication(processIdentifier: pid) else { return }
    _ = running.activate(options: [.activateAllWindows])
}

func prepare() {
    if prepared { return }
    prepared = true
    AXUIElementSetAttributeValue(app, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
    AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue)
    activateApp()
    Thread.sleep(forTimeInterval: 0.3)
}

func collect(_ root: AXUIElement, _ output: inout [AXUIElement], _ depth: Int = 0) {
    if depth > 30 || output.count > 5000 { return }
    output.append(root)
    guard let children = attr(root, kAXChildrenAttribute) as? [AXUIElement] else { return }
    for child in children {
        collect(child, &output, depth + 1)
    }
}

func allElements() -> [AXUIElement] {
    prepare()
    let roots: [AXUIElement]
    if let windows = attr(app, kAXWindowsAttribute) as? [AXUIElement] {
        roots = windows
    } else if let children = attr(app, kAXChildrenAttribute) as? [AXUIElement] {
        roots = children
    } else {
        roots = []
    }
    var output: [AXUIElement] = []
    for root in roots {
        collect(root, &output)
    }
    return output
}

func matches(_ element: AXUIElement, _ query: [String: Any]) -> Bool {
    let role = stringAttr(element, kAXRoleAttribute)
    let title = stringAttr(element, kAXTitleAttribute)
    let value = stringAttr(element, kAXValueAttribute)
    let domId = stringAttr(element, "AXDOMIdentifier")
    if let expected = query["role"] as? String, role != expected { return false }
    if let expected = query["title"] as? String, title != expected { return false }
    if let expected = query["value"] as? String, value != expected { return false }
    if let expected = query["domId"] as? String, domId != expected { return false }
    if let pattern = query["valueRegex"] as? String {
        if value.range(of: pattern, options: .regularExpression) == nil { return false }
    }
    return true
}

func find(_ query: [String: Any]) -> AXUIElement? {
    allElements().first { matches($0, query) }
}

func nodeInfo(_ element: AXUIElement) -> [String: Any] {
    return ["value": stringAttr(element, kAXValueAttribute)]
}

func waitFind(_ query: [String: Any], _ timeoutMilliseconds: Double) -> AXUIElement? {
    let deadline = Date().addingTimeInterval(timeoutMilliseconds / 1000.0)
    repeat {
        if let element = find(query) { return element }
        Thread.sleep(forTimeInterval: 0.1)
    } while Date() < deadline
    return nil
}

func visibleSummary() -> [String] {
    let roles: Set<String> = [
        "AXButton", "AXHeading", "AXStaticText", "AXTextField", "AXRadioButton",
        "AXPopUpButton", "AXCheckBox", "AXWebArea"
    ]
    let elements = allElements().filter { roles.contains(stringAttr($0, kAXRoleAttribute)) }
    return elements.prefix(80).map { element in
        let role = stringAttr(element, kAXRoleAttribute)
        let title = stringAttr(element, kAXTitleAttribute)
        let value = stringAttr(element, kAXValueAttribute)
        let domId = stringAttr(element, "AXDOMIdentifier")
        return "\(role)|\(title)|\(value)|\(domId)"
    }
}

func dumpTree(_ element: AXUIElement, _ depth: Int, _ lines: inout [String]) {
    if depth > 18 || lines.count > 800 { return }
    let role = stringAttr(element, kAXRoleAttribute)
    let subrole = stringAttr(element, kAXSubroleAttribute)
    let title = stringAttr(element, kAXTitleAttribute)
    let description = stringAttr(element, kAXDescriptionAttribute)
    let value = stringAttr(element, kAXValueAttribute)
    let domId = stringAttr(element, "AXDOMIdentifier")
    var line = String(repeating: "  ", count: depth) + role
    if !subrole.isEmpty { line += "/\(subrole)" }
    if !title.isEmpty { line += " title=\(title.debugDescription)" }
    if !description.isEmpty { line += " desc=\(description.debugDescription)" }
    if !value.isEmpty { line += " value=\(value.debugDescription)" }
    if !domId.isEmpty { line += " dom=\(domId.debugDescription)" }
    lines.append(line)
    if let children = attr(element, kAXChildrenAttribute) as? [AXUIElement] {
        for child in children {
            dumpTree(child, depth + 1, &lines)
        }
    }
}

func respond(_ object: [String: Any]) {
    if let data = try? JSONSerialization.data(withJSONObject: object),
       let line = String(data: data, encoding: .utf8) {
        print(line)
        fflush(stdout)
    }
}

func failure(_ message: String, includeVisible: Bool = false) -> [String: Any] {
    var result: [String: Any] = ["ok": false, "error": message]
    if includeVisible {
        result["visible"] = visibleSummary()
    }
    return result
}

while let line = readLine() {
    if line.isEmpty { continue }
    guard let data = line.data(using: .utf8),
          let command = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let operation = command["op"] as? String else {
        respond(["ok": false, "error": "Invalid command."])
        continue
    }
    let query = command["match"] as? [String: Any] ?? [:]
    switch operation {
    case "trust":
        respond(["ok": true, "trusted": AXIsProcessTrusted()])
    case "wait":
        let timeout = (command["timeoutMs"] as? Double) ?? 15000
        if let element = waitFind(query, timeout) {
            respond(["ok": true, "node": nodeInfo(element)])
        } else {
            respond(failure("Element not found.", includeVisible: true))
        }
    case "press":
        let timeout = (command["timeoutMs"] as? Double) ?? 15000
        guard let element = waitFind(query, timeout) else {
            respond(failure("Element not found.", includeVisible: true))
            continue
        }
        let error = AXUIElementPerformAction(element, kAXPressAction as CFString)
        if error == .success {
            respond(["ok": true, "node": nodeInfo(element)])
        } else {
            respond(failure("AXPress failed: \(error.rawValue)"))
        }
    case "type":
        let text = command["text"] as? String ?? ""
        guard let element = waitFind(query, 8000) else {
            respond(failure("Element not found.", includeVisible: true))
            continue
        }
        _ = AXUIElementSetAttributeValue(element, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        Thread.sleep(forTimeInterval: 0.1)
        let setError = AXUIElementSetAttributeValue(element, kAXValueAttribute as CFString, text as CFString)
        guard setError == .success else {
            respond(failure("Could not set the AX value: \(setError.rawValue)"))
            continue
        }
        Thread.sleep(forTimeInterval: 0.15)
        respond(["ok": true, "node": nodeInfo(element)])
    case "exists":
        let exists = find(query) != nil
        respond(["ok": true, "exists": exists])
    case "dump":
        prepare()
        var lines: [String] = []
        if let windows = attr(app, kAXWindowsAttribute) as? [AXUIElement] {
            for window in windows {
                dumpTree(window, 0, &lines)
            }
        }
        respond(["ok": true, "lines": lines])
    default:
        respond(["ok": false, "error": "Unknown operation: \(operation)"])
    }
}
