// The Mac shell: a window for the page, and the only code that touches Apple Calendar.
import Cocoa
import EventKit
import Security
import WebKit

// The app was first called Claude Cal. The old names are still read, so nothing is lost or doubled.
let markers = ["── Aegis Cal ──", "── Claude Cal ──"]
let tagScheme = "aegiscal", oldTagScheme = "claudecal"
let calendarName = "Aegis Cal", oldName = "Claude Cal"
struct Failure: LocalizedError { let text: String; init(_ t: String) { text = t }; var errorDescription: String? { text } }

final class CalendarBridge {
    let store = EKEventStore()
    let defaults = UserDefaults.standard

    var access: String {
        let s = EKEventStore.authorizationStatus(for: .event)
        if #available(macOS 14.0, *) { if s == .fullAccess { return "full" } }
        else if s.rawValue == 3 { return "full" } // .authorized before macOS 14
        return s == .notDetermined ? "none" : "denied"
    }
    func request(_ done: @escaping (String) -> Void) {
        let finish: (Bool, Error?) -> Void = { _, _ in DispatchQueue.main.async { self.store.reset(); done(self.access) } }
        if #available(macOS 14.0, *) { store.requestFullAccessToEvents(completion: finish) }
        else { store.requestAccess(to: .event, completion: finish) }
    }

    static let day: DateFormatter = { let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd"; return f }()
    func ms(_ d: Date) -> Double { (d.timeIntervalSince1970 * 1000).rounded() }
    func date(_ v: Any?) throws -> Date {
        guard let n = v as? NSNumber else { throw Failure("A date is missing.") }
        return Date(timeIntervalSince1970: n.doubleValue / 1000)
    }
    func hasInvitees(_ e: EKEvent) -> Bool { (e.attendees ?? []).contains { !$0.isCurrentUser } }

    /* Aegis Cal's own calendar holds follow-ups and private prep entries. */
    func ownCalendar(create: Bool) throws -> EKCalendar? {
        let mine = store.calendars(for: .event).filter { $0.allowsContentModifications }
        let saved = defaults.string(forKey: "ownCalendar").flatMap { store.calendar(withIdentifier: $0) }
        if let c = saved ?? mine.first(where: { $0.title == calendarName }) ?? mine.first(where: { $0.title == oldName }) {
            if c.title == oldName { c.title = calendarName; try? store.saveCalendar(c, commit: true) }
            defaults.set(c.calendarIdentifier, forKey: "ownCalendar")
            return c
        }
        guard create else { return nil }
        let icloud = store.sources.first { $0.sourceType == .calDAV && $0.title.lowercased().contains("icloud") }
        guard let source = icloud ?? store.defaultCalendarForNewEvents?.source ?? store.sources.first(where: { $0.sourceType == .local }) else { throw Failure("No calendar account was found.") }
        let c = EKCalendar(for: .event, eventStore: store)
        c.title = calendarName; c.source = source; c.color = NSColor.systemRed
        try store.saveCalendar(c, commit: true)
        defaults.set(c.calendarIdentifier, forKey: "ownCalendar")
        return c
    }
    static let tagPrefix = "\(tagScheme)://entry/"
    static func tagURL(_ t: String) -> URL? { t.addingPercentEncoding(withAllowedCharacters: .alphanumerics).flatMap { URL(string: tagPrefix + $0) } }
    static func tag(_ u: URL?) -> String? {
        guard let s = u?.absoluteString, let p = [tagPrefix, "\(oldTagScheme)://entry/"].first(where: { s.hasPrefix($0) }) else { return nil }
        return String(s.dropFirst(p.count)).removingPercentEncoding
    }
    func tag(_ e: EKEvent) -> String? { Self.tag(e.url) }
    func ownEvents() throws -> [EKEvent] {
        guard let c = try ownCalendar(create: false) else { return [] }
        let p = store.predicateForEvents(withStart: Date().addingTimeInterval(-400 * 86400), end: Date().addingTimeInterval(900 * 86400), calendars: [c])
        return store.events(matching: p).filter { tag($0) != nil }
    }

    func find(_ a: [String: Any]) throws -> EKEvent {
        guard let id = a["eventId"] as? String else { throw Failure("The appointment is missing.") }
        let start = try date(a["start"])
        let p = store.predicateForEvents(withStart: start.addingTimeInterval(-1), end: start.addingTimeInterval(86400), calendars: nil)
        guard let e = store.events(matching: p).first(where: { $0.eventIdentifier == id && abs($0.startDate.timeIntervalSince(start)) < 1 }) else { throw Failure("This appointment was moved or deleted. Sync and try again.") }
        return e
    }

    func call(_ method: String, _ a: [String: Any]) throws -> Any? {
        let open = ["status", "loadState", "saveState", "loadSession", "saveSession"]
        if !open.contains(method) && access != "full" { throw Failure("Aegis Cal does not have calendar access.") }
        switch method {
        case "status": return access
        case "calendars":
            let own = try ownCalendar(create: false)?.calendarIdentifier
            return store.calendars(for: .event).filter { $0.type != .birthday && $0.calendarIdentifier != own }.map { c -> [String: Any] in
                let k = c.color.usingColorSpace(.sRGB) ?? .gray
                return ["id": c.calendarIdentifier, "title": c.title, "source": c.source?.title ?? "", "writable": c.allowsContentModifications,
                        "color": String(format: "#%02x%02x%02x", Int(k.redComponent * 255), Int(k.greenComponent * 255), Int(k.blueComponent * 255))]
            }
        case "events":
            let ids = a["calendars"] as? [String] ?? []
            let picked = store.calendars(for: .event).filter { ids.contains($0.calendarIdentifier) }
            if picked.isEmpty { return [] }
            let p = store.predicateForEvents(withStart: try date(a["start"]), end: try date(a["end"]), calendars: picked)
            return store.events(matching: p).filter { $0.status != .canceled && $0.eventIdentifier != nil }.sorted { $0.startDate < $1.startDate }.map { e -> [String: Any] in
                let ext = e.calendarItemExternalIdentifier ?? e.calendarItemIdentifier
                let repeats = e.hasRecurrenceRules || e.isDetached
                let people = (e.attendees ?? []).filter { !$0.isCurrentUser }.map { p -> [String: Any] in
                    let u = p.url.absoluteString
                    return ["name": p.name ?? "", "email": u.lowercased().hasPrefix("mailto:") ? String(u.dropFirst(7)) : ""]
                }
                return ["key": repeats ? "\(ext)|\(Int(ms(e.occurrenceDate)))" : ext, "eventId": e.eventIdentifier!, "title": e.title ?? "", "start": ms(e.startDate), "end": ms(e.endDate),
                        "allDay": e.isAllDay, "location": e.location ?? "", "url": e.url?.absoluteString ?? "", "notes": e.notes ?? "", "attendees": people, "hasInvitees": hasInvitees(e),
                        "hasAlert": e.hasAlarms, "writable": e.calendar.allowsContentModifications, "calendarId": e.calendar.calendarIdentifier, "calendar": e.calendar.title]
            }
        case "writeNotes":
            let e = try find(a)
            guard let notes = a["notes"] as? String, let expected = a["expected"] as? String else { throw Failure("The notes are missing.") }
            guard (e.notes ?? "") == expected else { throw Failure("This appointment changed in Apple Calendar. Sync and try again.") }
            if hasInvitees(e) && markers.contains(where: { notes.contains($0) }) { throw Failure("Other people are invited, so notes were not added.") }
            e.notes = notes.isEmpty ? nil : notes
            try store.save(e, span: .thisEvent, commit: true)
            return nil
        case "ownEvents":
            return try ownEvents().map { e -> [String: Any] in
                ["tag": tag(e)!, "eventId": e.eventIdentifier ?? "", "title": e.title ?? "", "notes": e.notes ?? "", "location": e.location ?? "", "start": ms(e.startDate), "end": ms(e.endDate), "date": e.isAllDay ? Self.day.string(from: e.startDate) : ""]
            }
        case "saveOwn":
            guard let t = a["tag"] as? String, let link = Self.tagURL(t), let c = try ownCalendar(create: true) else { throw Failure("The entry could not be saved.") }
            let old = try ownEvents().first { tag($0) == t }
            let e = old ?? EKEvent(eventStore: store)
            e.calendar = c
            e.url = link
            e.title = a["title"] as? String ?? ""
            e.notes = a["notes"] as? String
            if let d = a["date"] as? String, let day = Self.day.date(from: d) {
                e.isAllDay = true; e.startDate = day; e.endDate = day
                if old == nil { e.addAlarm(EKAlarm(relativeOffset: 9 * 3600)) }
            } else {
                e.isAllDay = false; e.startDate = try date(a["start"]); e.endDate = try date(a["end"])
                if old == nil { for s in a["alerts"] as? [NSNumber] ?? [] { e.addAlarm(EKAlarm(relativeOffset: s.doubleValue)) } }
            }
            if let place = a["location"] as? String { e.location = place.isEmpty ? nil : place }
            e.availability = a["busy"] as? Bool == true ? .busy : .free
            try store.save(e, span: .thisEvent, commit: true)
            return nil
        case "deleteOwn":
            guard let t = a["tag"] as? String else { throw Failure("The entry is missing.") }
            let id = a["eventId"] as? String
            for e in try ownEvents() where tag(e) == t && (id == nil || e.eventIdentifier == id) { try store.remove(e, span: .thisEvent, commit: true) }
            return nil
        case "loadState": return (try? String(contentsOf: Self.stateFile, encoding: .utf8)) ?? (try? String(contentsOf: Self.oldStateFile, encoding: .utf8))
        case "saveState":
            try FileManager.default.createDirectory(at: Self.stateFile.deletingLastPathComponent(), withIntermediateDirectories: true)
            try Data((a["value"] as? String ?? "").utf8).write(to: Self.stateFile, options: .atomic)
            try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: Self.stateFile.path)
            return nil
        case "loadSession":
            var q = Self.keychain; q[kSecReturnData as String] = true
            var out: AnyObject?
            guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
            return String(data: d, encoding: .utf8)
        case "saveSession":
            SecItemDelete(Self.keychain as CFDictionary)
            if let v = a["value"] as? String, !v.isEmpty {
                var q = Self.keychain; q[kSecValueData as String] = Data(v.utf8)
                let s = SecItemAdd(q as CFDictionary, nil)
                if s != errSecSuccess { throw Failure("Your sign-in could not be saved in the Keychain (\(s)).") }
            }
            return nil
        default: throw Failure("Unknown request.")
        }
    }
    static let oldStateFile = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Claude Cal/state.json")
    static let stateFile = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Aegis Cal/state.json")
    static let keychain: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "Aegis Cal", kSecAttrAccount as String: "aegis"]
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKScriptMessageHandlerWithReply, WKNavigationDelegate {
    let calendar = CalendarBridge()
    var window: NSWindow!
    var web: WKWebView!
    let page = Bundle.main.url(forResource: "index", withExtension: "html")!

    func applicationDidFinishLaunching(_ n: Notification) {
        buildMenu()
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "cal")
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1080, height: 740), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "Aegis Cal"
        window.minSize = NSSize(width: 640, height: 480)
        window.isReleasedWhenClosed = false
        window.contentView = web
        window.center()
        window.setFrameAutosaveName("main")
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        web.loadFileURL(page, allowingReadAccessTo: page)
        NotificationCenter.default.addObserver(forName: .EKEventStoreChanged, object: calendar.store, queue: .main) { [weak self] _ in
            self?.web.evaluateJavaScript("window.aegisCalChanged && window.aegisCalChanged()", completionHandler: nil)
        }
    }
    func applicationShouldHandleReopen(_ s: NSApplication, hasVisibleWindows: Bool) -> Bool { window.makeKeyAndOrderFront(nil); return true }

    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage, replyHandler reply: @escaping (Any?, String?) -> Void) {
        guard m.frameInfo.isMainFrame, let body = m.body as? [String: Any], let method = body["method"] as? String else { return reply(nil, "Unknown request.") }
        let send: (Any?) -> Void = { v in
            guard let v = v, let d = try? JSONSerialization.data(withJSONObject: v, options: .fragmentsAllowed) else { return reply(NSNull(), nil) }
            reply(String(data: d, encoding: .utf8), nil)
        }
        if method == "requestAccess" { return calendar.request(send) }
        let args = (body["args"] as? String).flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] } ?? [:]
        do { send(try calendar.call(method, args)) } catch { reply(nil, error.localizedDescription) }
    }
    // The window only ever shows its own page.
    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler d: @escaping (WKNavigationActionPolicy) -> Void) {
        d(a.request.url?.path == page.path && a.request.url?.isFileURL == true ? .allow : .cancel)
    }

    func buildMenu() {
        let bar = NSMenu()
        func menu(_ title: String, _ items: [(String, Selector, String)]) {
            let m = NSMenu(title: title), i = NSMenuItem()
            items.forEach { m.addItem(withTitle: $0.0, action: $0.1, keyEquivalent: $0.2) }
            i.submenu = m; bar.addItem(i)
        }
        menu("Aegis Cal", [("Hide Aegis Cal", #selector(NSApplication.hide(_:)), "h"), ("Quit Aegis Cal", #selector(NSApplication.terminate(_:)), "q")])
        menu("Edit", [("Undo", Selector(("undo:")), "z"), ("Cut", #selector(NSText.cut(_:)), "x"), ("Copy", #selector(NSText.copy(_:)), "c"), ("Paste", #selector(NSText.paste(_:)), "v"), ("Select All", #selector(NSText.selectAll(_:)), "a")])
        menu("Window", [("Close", #selector(NSWindow.performClose(_:)), "w"), ("Minimise", #selector(NSWindow.performMiniaturize(_:)), "m")])
        NSApp.mainMenu = bar
    }
}

if CommandLine.arguments.contains("--self-test") {
    for t in ["follow/ref-a1-b2", "prep/ABC:12@icloud.com|1798602064000", "prep/陈 é%2F"] where CalendarBridge.tag(CalendarBridge.tagURL(t)) != t { print("tag failed: \(t)"); exit(1) }
    guard CalendarBridge.tag(URL(string: "claudecal://entry/follow%2Fa")) == "follow/a" else { print("old tag failed"); exit(1) }
    guard Bundle.main.url(forResource: "index", withExtension: "html") != nil, Bundle.main.object(forInfoDictionaryKey: "NSCalendarsFullAccessUsageDescription") != nil else { print("bundle incomplete"); exit(1) }
    print("self-test passed"); exit(0)
}
let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
