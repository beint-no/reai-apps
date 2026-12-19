import Foundation
import Network

struct Drawer: Codable, Equatable, Sendable {
    struct Reading: Codable, Equatable, Sendable {
        var observedAt = ReAIAPI.instant(.now)
        let open: Bool?
    }

    var id = UUID()
    let point: Int
    let closedLevel: Bool
    var lastOpen = false
    var edges: [Reading] = []
}

extension RawPrinter {
    func drawerLevel(_ settings: PrinterSettings, pulseIfClosed drawer: Drawer? = nil) async -> Bool? {
        guard settings.kind == .network, settings.configured, let port = NWEndpoint.Port(rawValue: UInt16(settings.port)) else { return nil }
        let socket = NWConnection(host: NWEndpoint.Host(settings.host), port: port, using: .tcp)
        let queue = DispatchQueue(label: "no.reai.posprintbridge.drawer")
        let gate = Gate()
        return await withCheckedContinuation { continuation in
            let finish: @Sendable (Bool?) -> Void = { value in
                if gate.claim() { socket.cancel(); continuation.resume(returning: value) }
            }
            socket.start(queue: queue)
            socket.send(content: Data([0x10, 4, 1]), completion: .contentProcessed { error in
                guard error == nil else { finish(nil); return }
                socket.receive(minimumIncompleteLength: 1, maximumLength: 2) { data, _, _, error in
                    guard error == nil, data?.count == 1, let byte = data?.first, byte & 0xBB == 0x12 else { finish(nil); return }
                    let level = byte & 4 != 0
                    guard let drawer, level == drawer.closedLevel else { finish(level); return }
                    let signal = Data([0x1B, 0x70, settings.useDrawerPin5 == true ? 1 : 0, 25, 250])
                    socket.send(content: signal, completion: .contentProcessed { error in
                        finish(error == nil ? level : nil)
                    })
                }
            })
            queue.asyncAfter(deadline: .now() + .milliseconds(800)) { finish(nil) }
        }
    }
}
