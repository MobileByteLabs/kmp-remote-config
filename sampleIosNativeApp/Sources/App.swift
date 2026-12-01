import SwiftUI
import RConfig

@main
struct RConfigNativeSampleApp: App {
    init() {
        // A publishable key is not a secret: the server binds it to the package name.
        RConfig.configure(
            publishableKey: "rck_test_6ru6HtYkl9xYJLvdAawTxiyJGyUgoj1E",
            packageName: "com.mobilebytesensei.rconfig",
            appVersion: "1.0.0",
            defaults: ["max_upload_mb": 50, "checkout_copy": "Proceed to checkout"]
        )
    }

    var body: some Scene {
        WindowGroup { ContentView() }
    }
}

struct ContentView: View {
    @State private var keys: [String] = RConfig.shared.keys
    @State private var status = "fetching…"
    @State private var updated = "real-time: listening"
    @Environment(\.scenePhase) private var phase

    var body: some View {
        ZStack {
            List {
                Section(header: Text(status)) {
                    ForEach(keys, id: \.self) { key in
                        HStack {
                            Text(key).font(.callout)
                            Spacer()
                            Text(RConfig.shared.string(key)).font(.callout.bold())
                            Text(RConfig.shared.source(key)).font(.caption2.monospaced()).foregroundStyle(.indigo)
                        }
                    }
                }
                Section { Text(updated).font(.footnote) }
            }
            .navigationTitle("rconfig — SwiftUI")
            // Server-delivered templates (dialogs, sheets, banners) render over the screen.
            RConfigTemplateView()
        }
        .task {
            do {
                let changed = try await RConfig.shared.fetchAndActivate()
                status = "last fetch: \(RConfig.shared.lastFetchStatus)\(changed ? " · activated" : "")"
            } catch {
                status = "fetch failed: \(error.localizedDescription)"
            }
            keys = RConfig.shared.keys
        }
        .task {
            for await changed in RConfig.shared.updates {
                RConfig.shared.activate()
                updated = "real-time: updated \(changed.sorted().joined(separator: ", "))"
                keys = RConfig.shared.keys
            }
        }
        .onChange(of: phase) { p in if p == .background { RConfig.shared.flushEvents() } }
    }
}
