import Network
import SwiftUI

enum Service: String, CaseIterable {
    case nets = "Nets Connect@Cloud"
    case nexi = "Nexi SmartPOS"
    case worldline = "Worldline Terminal API • Integration"
    case adyen = "Adyen Cloud Device API • Test"
    case stripe = "Stripe Terminal"
    case sumUp = "SumUp Cloud API"
    case zettle = "Zettle Reader Connect"

    var host: String {
        switch self {
        case .nets: "connectcloud.aws.nets.eu"
        case .nexi: "api.npay.eu"
        case .worldline: "api.terminal.iacc.global.worldline-solutions.com"
        case .adyen: "device-api-test.adyen.com"
        case .stripe: "api.stripe.com"
        case .sumUp: "api.sumup.com"
        case .zettle: "reader-connect.zettle.com"
        }
    }
}

@MainActor @Observable
final class CloudCheck {
    private var connection: NWConnection?
    private(set) var result = ""
    var active: Bool { connection != nil }

    func start(_ service: Service) {
        stop()
        let check = NWConnection(host: NWEndpoint.Host(service.host), port: .https, using: .tls)
        connection = check
        check.stateUpdateHandler = { [weak self] state in
            Task { @MainActor in
                guard let self, self.connection === check else { return }
                switch state {
                case .ready: self.finish("TLS connection verified")
                case .failed: self.finish("Connection failed. Check the network and certificate trust.")
                default: break
                }
            }
        }
        check.start(queue: .main)
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(10))
            guard let self, self.connection === check else { return }
            self.finish("No TLS connection within 10 seconds. Check DNS and firewall settings.")
        }
    }

    func stop() { finish("") }

    private func finish(_ message: String) {
        connection?.cancel()
        connection = nil
        result = message
    }
}

struct CloudView: View {
    @State private var service = Service.nets
    @State private var check = CloudCheck()

    var body: some View {
        GroupBox {
            VStack(alignment: .leading, spacing: 15) {
                Text("Provider connectivity").font(.headline)
                Text("Check whether this register can reach the selected service over TLS. No sign-in or payment data is sent.")
                Picker("Service", selection: $service) {
                    ForEach(Service.allCases, id: \.self) { item in Text(item.rawValue).tag(item) }
                }.disabled(check.active).onChange(of: service) { check.stop() }
                Text("\(service.host):443").monospaced().textSelection(.enabled)
                HStack {
                    Button(check.active ? "Stop" : "Check TLS") {
                        if check.active { check.stop() } else { check.start(service) }
                    }
                    if check.active { ProgressView().controlSize(.small) }
                    Text(check.result)
                }
                Divider()
                Text("This checks the register’s network only. Ask the supplier to verify terminal support, pairing and merchant access.").foregroundStyle(.secondary)
            }.frame(maxWidth: .infinity, alignment: .leading).padding(12)
        }.onDisappear { check.stop() }
    }
}
