import Foundation
@_exported import RConfigCore
#if canImport(SwiftUI) && canImport(UIKit)
import SwiftUI
import UIKit
#endif

/// The SDK for Swift: `try await RConfig.shared.fetchAndActivate()`, typed getters, an `updates`
/// stream of changed keys, and `RConfigTemplateView` for server-delivered templates.
public final class RConfig {
    public private(set) static var shared: RConfig!

    /// The Kotlin skin underneath, for anything not wrapped here.
    public let apple: RConfigApple

    private init(apple: RConfigApple) { self.apple = apple }

    /// Starts the SDK once per process; later calls return the first instance.
    @discardableResult
    public static func configure(
        publishableKey: String,
        packageName: String = Bundle.main.bundleIdentifier ?? "",
        appVersion: String = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0",
        defaults: [String: Any] = [:],
        signals: [String: Any] = [:]
    ) -> RConfig {
        if let existing = shared { return existing }
        let options = RConfigOptions(publishableKey: publishableKey, packageName: packageName, appVersion: appVersion)
        options.platform = "ios"
        options.defaults = defaults
        options.signals = signals
        let rc = RConfig(apple: RConfigApple.companion.initialize(options: options))
        shared = rc
        return rc
    }

    /// Fetches and activates; true when new values were applied.
    @discardableResult
    public func fetchAndActivate() async throws -> Bool {
        try await withCheckedThrowingContinuation { cont in
            apple.fetchAndActivate { changed, error in
                if let error { cont.resume(throwing: error) } else { cont.resume(returning: changed.boolValue) }
            }
        }
    }

    @discardableResult public func activate() -> Bool { apple.activate() }

    public func string(_ key: String) -> String { apple.getString(key: key) }
    public func bool(_ key: String) -> Bool { apple.getBoolean(key: key) }
    public func int(_ key: String) -> Int64 { apple.getLong(key: key) }
    public func double(_ key: String) -> Double { apple.getDouble(key: key) }

    /// "STATIC", "DEFAULT" or "REMOTE".
    public func source(_ key: String) -> String { apple.getSource(key: key) }
    public var keys: [String] { apple.getKeys() }
    public var lastFetchStatus: String { apple.lastFetchStatus() }

    /// The keys each publish changed. Activate when the screen can take new values.
    public var updates: AsyncStream<Set<String>> {
        AsyncStream { continuation in
            let remove = apple.addOnConfigUpdateListener { keys in continuation.yield(keys) }
            continuation.onTermination = { _ in _ = remove() }
        }
    }

    public func logEvent(_ name: String, params: [String: Any] = [:]) { apple.logEvent(name: name, params: params) }

    /// Sends queued analytics now — call when the scene moves to the background.
    public func flushEvents() { apple.flushEvents() }
}

#if canImport(SwiftUI) && canImport(UIKit)
/// Renders whatever template the server delivers (dialog, sheet, banner, full screen). Put it over
/// your content in a `ZStack` or `.overlay`; it is transparent and only takes touches while a
/// template is showing.
public struct RConfigTemplateView: View {
    private let rc: RConfig
    @State private var showing = false
    public init(_ rc: RConfig = .shared) { self.rc = rc }
    public var body: some View {
        Host(rc: rc, showing: $showing).allowsHitTesting(showing)
    }

    private struct Host: UIViewControllerRepresentable {
        let rc: RConfig
        @Binding var showing: Bool
        func makeUIViewController(context: Context) -> UIViewController {
            let binding = $showing
            let compose = RConfigViewControllers.shared.templateHost(rc: rc.apple) { visible in
                binding.wrappedValue = visible.boolValue
            }
            return ClearContainer(child: compose)
        }
        func updateUIViewController(_ controller: UIViewController, context: Context) {}
    }
}

/// Hosts the Compose layer and keeps every view in it transparent, so the app shows through
/// around a template and nothing at all is drawn when none is showing. Compose's controller
/// paints its own background when it lays out, so this re-clears after every layout.
private final class ClearContainer: UIViewController {
    private let child: UIViewController
    init(child: UIViewController) {
        self.child = child
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .clear
        view.isOpaque = false
        addChild(child)
        child.view.frame = view.bounds
        child.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(child.view)
        child.didMove(toParent: self)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        clear(child.view)
    }

    private func clear(_ v: UIView) {
        v.backgroundColor = .clear
        v.isOpaque = false
        v.layer.isOpaque = false
        v.subviews.forEach(clear)
    }
}
#endif
