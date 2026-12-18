import Darwin
import Foundation
import Network
import Observation

func privateAddress(_ value: String) -> IPv4Address? {
    guard let address = IPv4Address(value), address.debugDescription == value else { return nil }
    let bytes = address.rawValue
    return bytes[0] == 10 || (bytes[0] == 172 && (16...31).contains(bytes[1]))
        || (bytes[0] == 192 && bytes[1] == 168) ? address : nil
}

func registerAddresses() -> [String] {
    var first: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&first) == 0, let first else { return [] }
    defer { freeifaddrs(first) }
    var addresses = Set<String>()
    for interface in sequence(first: first, next: { $0.pointee.ifa_next }) {
        let entry = interface.pointee
        guard entry.ifa_flags & UInt32(IFF_UP) != 0, let address = entry.ifa_addr,
              address.pointee.sa_family == AF_INET else { continue }
        var host = [CChar](repeating: 0, count: Int(NI_MAXHOST))
        guard getnameinfo(address, socklen_t(address.pointee.sa_len), &host, socklen_t(host.count),
                          nil, 0, NI_NUMERICHOST) == 0 else { continue }
        let ip = String(decoding: host.prefix { $0 != 0 }.map { UInt8(bitPattern: $0) }, as: UTF8.self)
        if privateAddress(ip) != nil { addresses.insert(ip) }
    }
    return addresses.sorted()
}

@MainActor @Observable
final class Probe {
    var title = "Ready to test"
    var detail = "Run a self-test on this Mac or listen for a dedicated test terminal."
    var active = false
    var passed = false
    var report = ""
    private var listener: NWListener?
    private var client: NWConnection?
    private var timer: Task<Void, Never>?
    private var endpoint = ""

    func stop() {
        finish("Stopped", "The listener is closed.")
    }

    private func finish(_ title: String, _ detail: String, passed: Bool = false) {
        timer?.cancel()
        timer = nil
        client?.cancel()
        client = nil
        listener?.cancel()
        listener = nil
        active = false
        self.passed = passed
        self.title = title
        self.detail = detail
        report = ["ReAI Terminal Check • macOS", Date.now.ISO8601Format(), endpoint, title, detail]
            .filter { !$0.isEmpty }.joined(separator: "\n")
    }

    func start(register: String, terminal: String, port: String, selfTest: Bool) {
        guard !active else { return }
        endpoint = ""
        let local: IPv4Address
        let expected: IPv4Address
        let service: NWEndpoint.Port
        if selfTest {
            local = .loopback
            expected = .loopback
            service = .any
            endpoint = "Loopback only"
        } else {
            guard let address = privateAddress(register), registerAddresses().contains(register),
                  let peer = privateAddress(terminal), !registerAddresses().contains(terminal),
                  let number = UInt16(port), number >= 1024, let ecr = NWEndpoint.Port(rawValue: number) else {
                finish("Check the settings", "Choose a local address, a different private terminal IPv4 address and a port from 1024 to 65535.")
                return
            }
            local = address
            expected = peer
            service = ecr
            endpoint = "Register \(register):\(port) • Expected terminal \(terminal)"
        }
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: .ipv4(local), port: service)
        do {
            let server = try NWListener(using: parameters)
            listener = server
            active = true
            passed = false
            report = ""
            title = "Starting…"
            detail = endpoint
            server.stateUpdateHandler = { [weak self, weak server] state in
                Task { @MainActor in
                    guard let self, let server, self.listener === server else { return }
                    switch state {
                    case .ready:
                        if selfTest, let bound = server.port {
                            let client = NWConnection(host: .ipv4(.loopback), port: bound, using: .tcp)
                            self.client = client
                            client.start(queue: .main)
                        } else {
                            self.title = "Listening for 60 seconds"
                            self.detail = "Set the test terminal’s ECR address to \(register) and port to \(port)."
                        }
                    case .failed(let error), .waiting(let error):
                        self.finish("Cannot listen", "\(error.localizedDescription) Check the address, port and local network permission.")
                    default: break
                    }
                }
            }
            server.newConnectionHandler = { [weak self, weak server] connection in
                // Only compare the peer address. Never request or transmit terminal payloads.
                defer { connection.cancel() }
                guard case let .hostPort(.ipv4(peer), _) = connection.endpoint,
                      peer.rawValue == expected.rawValue else { return }
                Task { @MainActor in
                    guard let self, let server, self.listener === server else { return }
                    if selfTest {
                        self.finish("Self-test passed", "This Mac accepted a local TCP connection. The shop network and terminal are still untested.", passed: true)
                    } else {
                        self.finish("Connection received", "\(terminal) reached \(register):\(port). TCP only. Restore the test terminal’s original settings.", passed: true)
                    }
                }
            }
            server.start(queue: .main)
            timer = Task { [weak self] in
                try? await Task.sleep(for: .seconds(selfTest ? 5 : 60))
                guard !Task.isCancelled else { return }
                self?.finish("No matching connection", "Check the addresses, ECR port and firewall. Restore any changed terminal settings.")
            }
        } catch {
            finish("Cannot listen", error.localizedDescription)
        }
    }
}
