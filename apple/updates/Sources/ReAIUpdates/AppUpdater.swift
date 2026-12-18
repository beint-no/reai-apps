import Combine
import Foundation
import Sparkle

@MainActor
public final class AppUpdater: NSObject, ObservableObject, SPUUpdaterDelegate {
    @Published public private(set) var canCheck = false
    private var controller: SPUStandardUpdaterController?
    private let isIdle: () -> Bool

    public init(isIdle: @escaping @MainActor () -> Bool) {
        self.isIdle = isIdle
        super.init()
        guard let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String,
              version != "0.0.0" else { return }
        let controller = SPUStandardUpdaterController(startingUpdater: false, updaterDelegate: self, userDriverDelegate: nil)
        self.controller = controller
        controller.updater.publisher(for: \.canCheckForUpdates).assign(to: &$canCheck)
        controller.startUpdater()
    }

    public var available: Bool { canCheck && isIdle() }

    public func check() {
        if available { controller?.checkForUpdates(nil) }
    }

    public func updater(_ updater: SPUUpdater, mayPerform updateCheck: SPUUpdateCheck) throws {
        guard isIdle() else {
            throw NSError(domain: "no.reai.updates", code: 1,
                          userInfo: [NSLocalizedDescriptionKey: "Finish the current task before updating."])
        }
        let weekday = Calendar(identifier: .gregorian).component(.weekday, from: Date())
        if updateCheck != .updates, !(2...6).contains(weekday) {
            throw NSError(domain: "no.reai.updates", code: 2,
                          userInfo: [NSLocalizedDescriptionKey: "Automatic update checks run on weekdays."])
        }
    }

    public func updaterShouldRelaunchApplication(_ updater: SPUUpdater) -> Bool { isIdle() }
}
