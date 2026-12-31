import AVFoundation
import Capacitor
import CoreLocation
import LocalAuthentication
import UIKit

/// Where you are, for the live map and place alerts.
/// Moving: a fix every 25 m or so. Still for 4 minutes: GPS off, and a 120 m circle around you wakes it up again.
/// iOS also relaunches the app for this after a restart or if it was swiped away (needs "Always").
final class WakoraLocation: NSObject, CLLocationManagerDelegate {
    static let shared = WakoraLocation()
    private let m = CLLocationManager()
    private let d = UserDefaults.standard
    private var tracking = false, resting = false, asking = false
    private var anchor: CLLocation?, anchorAt = Date(), lastSent = Date.distantPast
    private(set) var last: CLLocation?
    var onFix: ((CLLocation) -> Void)?
    var onError: ((Int) -> Void)?
    var onAuth: (() -> Void)?
    private var watching = false

    override init() {
        super.init()
        m.delegate = self
        m.pausesLocationUpdatesAutomatically = false
        UIDevice.current.isBatteryMonitoringEnabled = true
    }

    var auth: String {
        switch m.authorizationStatus {
        case .authorizedAlways: return "always"
        case .authorizedWhenInUse: return "use"
        case .notDetermined: return "ask"
        default: return "no"
        }
    }
    func ask(always: Bool) {
        if m.authorizationStatus == .notDetermined { asking = always; m.requestWhenInUseAuthorization() } else if always && m.authorizationStatus == .authorizedWhenInUse { m.requestAlwaysAuthorization() } else { onAuth?() }
    }

    // MARK: the live map
    func boot() { if d.string(forKey: "wk.url") != nil { run() } }
    func start(url: String, key: String, api: String) {
        d.set(url, forKey: "wk.url"); d.set(key, forKey: "wk.key"); d.set(api, forKey: "wk.api")
        if !tracking { run() }
    }
    func stop() {
        ["wk.url", "wk.key", "wk.api"].forEach { d.removeObject(forKey: $0) }
        tracking = false; resting = false; anchor = nil
        m.stopMonitoringSignificantLocationChanges(); dropRest()
        if watching { gps(true) } else { m.stopUpdatingLocation() }
        m.allowsBackgroundLocationUpdates = false
    }
    private func run() {
        guard [.authorizedAlways, .authorizedWhenInUse].contains(m.authorizationStatus) else { return }
        tracking = true; resting = false; anchor = nil
        m.allowsBackgroundLocationUpdates = true
        m.showsBackgroundLocationIndicator = false
        if m.authorizationStatus == .authorizedAlways { m.startMonitoringSignificantLocationChanges() }
        gps(true)
    }
    private func gps(_ on: Bool) {
        if on {
            m.desiredAccuracy = watching ? kCLLocationAccuracyBest : kCLLocationAccuracyNearestTenMeters
            m.distanceFilter = watching ? 5 : 25
            m.startUpdatingLocation()
        } else if !watching { m.stopUpdatingLocation() }
    }
    private func dropRest() { m.monitoredRegions.filter { $0.identifier == "wk.rest" }.forEach { m.stopMonitoring(for: $0) } }
    private func wake() { guard tracking else { return }; resting = false; anchor = nil; dropRest(); gps(true) }
    private func rest(_ l: CLLocation) {
        // the circle only wakes the app with "Always". Without it, just use less power
        guard m.authorizationStatus == .authorizedAlways else { m.desiredAccuracy = kCLLocationAccuracyHundredMeters; m.distanceFilter = 100; return }
        resting = true
        let r = CLCircularRegion(center: l.coordinate, radius: 120, identifier: "wk.rest"); r.notifyOnEntry = false; r.notifyOnExit = true
        dropRest(); m.startMonitoring(for: r); send(l, still: true); gps(false)
    }

    // MARK: the app asking while it's open
    func watch(_ on: Bool) { watching = on; if on { gps(true) } else if tracking && !resting { gps(true) } else { m.stopUpdatingLocation() } }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations ls: [CLLocation]) {
        guard let l = ls.last, l.horizontalAccuracy >= 0, -l.timestamp.timeIntervalSinceNow < 60 else { return }
        last = l; onFix?(l)
        guard tracking, l.horizontalAccuracy < 1500 else { return }
        if resting { if let a = anchor, l.distance(from: a) > 150 + l.horizontalAccuracy { wake() } else { return } }
        if let a = anchor, l.distance(from: a) <= max(60, min(l.horizontalAccuracy, 150)) {
            if Date().timeIntervalSince(anchorAt) > 240 { rest(l); return }
        } else { anchor = l; anchorAt = Date() }
        if Date().timeIntervalSince(lastSent) >= 12 { send(l, still: false) }
    }
    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        if let e = error as? CLError, e.code == .locationUnknown { return }
        onError?((error as? CLError)?.code == .denied ? 1 : 2)
    }
    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        if asking && manager.authorizationStatus == .authorizedWhenInUse { asking = false; manager.requestAlwaysAuthorization() }
        if manager.authorizationStatus != .notDetermined { onAuth?() }
        if d.string(forKey: "wk.url") != nil { run() }
        if watching { gps(true) }
    }

    private func send(_ l: CLLocation, still: Bool) {
        guard let u = d.string(forKey: "wk.url").flatMap(URL.init), let k = d.string(forKey: "wk.key"), let a = d.string(forKey: "wk.api") else { return }
        lastSent = Date()
        let b = UIDevice.current.batteryLevel, s = UIDevice.current.batteryState
        var j: [String: Any] = ["la": l.coordinate.latitude, "lo": l.coordinate.longitude, "ac": Int(l.horizontalAccuracy.rounded()), "still": still, "ch": s == .charging || s == .full]
        if l.speed >= 0 { j["sp"] = l.speed }
        if b >= 0 { j["bt"] = Int((b * 100).rounded()) }
        var r = URLRequest(url: u, timeoutInterval: 20)
        r.httpMethod = "POST"; r.setValue("application/json", forHTTPHeaderField: "Content-Type"); r.setValue(a, forHTTPHeaderField: "apikey"); r.setValue(k, forHTTPHeaderField: "x-wk-key")
        r.httpBody = try? JSONSerialization.data(withJSONObject: j)
        fetch(r) { [weak self] data in
            // the server is the boss: sharing ended there means it ends here
            if let data, let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any], o["on"] as? Bool == false { self?.stop() }
        }
    }
    private func fetch(_ r: URLRequest, _ done: ((Data?) -> Void)? = nil) {
        var t = UIBackgroundTaskIdentifier.invalid
        let end = { if t != .invalid { UIApplication.shared.endBackgroundTask(t); t = .invalid } }
        t = UIApplication.shared.beginBackgroundTask(withName: "wakora") { end() }
        URLSession.shared.dataTask(with: r) { data, _, _ in DispatchQueue.main.async { done?(data); end() } }.resume()
    }

    // MARK: places. Each one has a private link the server already knows
    func fences(_ list: [[String: Any]]) {
        m.monitoredRegions.filter { $0.identifier.hasPrefix("wk.p.") }.forEach { m.stopMonitoring(for: $0) }
        var links: [String: String] = [:]
        for p in list.prefix(18) {
            guard let id = p["id"] as? String, let la = p["lat"] as? Double, let lo = p["lng"] as? Double, let url = p["url"] as? String else { continue }
            let r = CLCircularRegion(center: .init(latitude: la, longitude: lo), radius: max(100, min(p["r"] as? Double ?? 150, m.maximumRegionMonitoringDistance)), identifier: "wk.p." + id)
            r.notifyOnEntry = true; r.notifyOnExit = true
            links[r.identifier] = url; m.startMonitoring(for: r)
        }
        d.set(links, forKey: "wk.places")
    }
    private func crossed(_ r: CLRegion, _ ev: String) {
        if r.identifier == "wk.rest" { wake(); return }
        if let s = (d.dictionary(forKey: "wk.places") as? [String: String])?[r.identifier], let u = URL(string: s + ev) { fetch(URLRequest(url: u, timeoutInterval: 20)) }
        wake()
    }
    func locationManager(_ manager: CLLocationManager, didEnterRegion region: CLRegion) { crossed(region, "arrive") }
    func locationManager(_ manager: CLLocationManager, didExitRegion region: CLRegion) { crossed(region, "leave") }
}

/// What the app's pages can ask the phone for
@objc(WakoraPlugin)
public class WakoraPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "WakoraPlugin", jsName = "Wakora"
    public let pluginMethods: [CAPPluginMethod] = ["info", "ask", "start", "stop", "watch", "fences", "face", "icon", "settings"].map { CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise) }
    private var loc: WakoraLocation { WakoraLocation.shared }
    private var waiting: CAPPluginCall?

    override public func load() {
        DispatchQueue.main.async {
            self.loc.onFix = { l in self.notifyListeners("fix", data: ["latitude": l.coordinate.latitude, "longitude": l.coordinate.longitude, "accuracy": l.horizontalAccuracy, "speed": l.speed, "heading": l.course, "t": l.timestamp.timeIntervalSince1970 * 1000]) }
            self.loc.onError = { self.notifyListeners("nofix", data: ["code": $0]) }
            self.loc.onAuth = { self.waiting?.resolve(["loc": self.loc.auth]); self.waiting = nil }
        }
    }
    @objc func info(_ c: CAPPluginCall) {
        DispatchQueue.main.async {
            let s = UIDevice.current.batteryState
            c.resolve(["loc": self.loc.auth, "battery": UIDevice.current.batteryLevel, "charging": s == .charging || s == .full, "face": LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: nil), "icon": UIApplication.shared.alternateIconName ?? ""])
        }
    }
    @objc func ask(_ c: CAPPluginCall) { DispatchQueue.main.async { self.waiting?.resolve(["loc": self.loc.auth]); self.waiting = c; self.loc.ask(always: c.getBool("always") ?? false)
        // iOS doesn't answer if the person keeps "While Using"
        DispatchQueue.main.asyncAfter(deadline: .now() + 20) { if self.waiting === c { c.resolve(["loc": self.loc.auth]); self.waiting = nil } } } }
    @objc func start(_ c: CAPPluginCall) { DispatchQueue.main.async { guard let u = c.getString("url"), let k = c.getString("key"), let a = c.getString("api") else { return c.reject("missing") }; self.loc.start(url: u, key: k, api: a); c.resolve() } }
    @objc func stop(_ c: CAPPluginCall) { DispatchQueue.main.async { self.loc.stop(); c.resolve() } }
    @objc func watch(_ c: CAPPluginCall) { DispatchQueue.main.async { self.loc.watch(c.getBool("on") ?? true); c.resolve() } }
    @objc func fences(_ c: CAPPluginCall) { DispatchQueue.main.async { self.loc.fences((c.getArray("list") ?? []).compactMap { $0 as? [String: Any] }); c.resolve() } }
    @objc func face(_ c: CAPPluginCall) {
        LAContext().evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "Unlock Wakora Lab") { ok, _ in c.resolve(["ok": ok]) }
    }
    @objc func icon(_ c: CAPPluginCall) {
        DispatchQueue.main.async { let n = c.getString("name") ?? ""; UIApplication.shared.setAlternateIconName(n.isEmpty ? nil : n) { e in if let e { c.reject(e.localizedDescription) } else { c.resolve() } } }
    }
    @objc func settings(_ c: CAPPluginCall) { DispatchQueue.main.async { if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) }; c.resolve() } }
}

class WakoraViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(WakoraPlugin())
        // songs and videos follow the ring switch and never cut off music that is already playing
        try? AVAudioSession.sharedInstance().setCategory(.ambient)
    }
}
