import SwiftUI

struct RegisterAccess {
    let host, terminal, token: String

    init?(_ code: String) {
        let parts = code.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: "/", omittingEmptySubsequences: false)
        guard parts.count == 3, parts[0].count <= 253,
              parts[0].wholeMatch(of: /[a-z0-9.-]+\.[a-z]{2,}/) != nil,
              parts[1].wholeMatch(of: /t-(00|19)[0-9]{8}/) != nil,
              parts[2].wholeMatch(of: /[a-f0-9]{64}/) != nil else { return nil }
        host = String(parts[0])
        terminal = String(parts[1])
        token = String(parts[2])
    }
}

struct RegisterOrder: Decodable {
    enum Phase: String, Decodable {
        case idle, ready, pending, review, unsupported, settling, verifying, paid, refunded, failed
    }

    let phase: Phase
    let terminal: String
    let id, reference, operation, customer, merchant, result, scheme: String?
    let amount: Int?

    var live: Bool { terminal.hasPrefix("t-00") }
    var unfinished: Bool { ![.idle, .paid, .refunded, .failed].contains(phase) }
    var headline: String {
        switch phase {
        case .idle: "Waiting for an order from the server"
        case .ready: "Check the order before starting."
        case .pending: "Check the terminal. Do not start another payment."
        case .unsupported: "Unsupported payment details. Cancel this attempt."
        case .review: "Authorized. Record the order and issue the receipt before confirming."
        case .settling, .verifying: "Verifying the final result. Do not retry."
        case .paid: "Payment committed"
        case .refunded: "Refund committed"
        case .failed: "Unsuccessful • \(result ?? "Unknown")"
        }
    }

    func valid(for access: RegisterAccess, previous: RegisterOrder?) -> Bool {
        guard terminal == access.terminal else { return false }
        if phase == .idle { return previous == nil && id == nil }
        guard let id, UUID(uuidString: id) != nil, let amount, (1...9999999999).contains(amount),
              let reference, reference.wholeMatch(of: /[A-Za-z0-9_-]{1,48}/) != nil,
              operation == "purchase" || operation == "refund",
              phase != .review || customer?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false,
              phase != .paid || (operation == "purchase" && result == "SUCCESS"),
              phase != .refunded || (operation == "refund" && result == "SUCCESS") else { return false }
        if let previous {
            return previous.id == id && previous.amount == amount &&
                previous.reference == reference && previous.operation == operation
        }
        return true
    }
}

@Observable @MainActor
final class SmartPOS {
    private var access: RegisterAccess?
    private var unresolved: RegisterOrder?
    private(set) var order: RegisterOrder?
    private(set) var busy = false
    private(set) var error = ""
    var host: String? { access?.host }

    private let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.urlCredentialStorage = nil
        config.httpCookieStorage = nil
        config.timeoutIntervalForResource = 32
        return URLSession(configuration: config)
    }()

    func disconnect() {
        guard !busy else { return }
        access = nil
        unresolved = nil
        order = nil
        error = ""
    }

    func send(_ action: String, code: String? = nil) async {
        guard !busy else { return }
        if let code { access = RegisterAccess(code) }
        guard let access, let url = URL(string: "https://\(access.host)/v1/terminal") else {
            error = "Enter a pairing code from your register server."
            return
        }
        busy = true
        defer { busy = false }
        let previous = unresolved ?? (action == "current" && order?.unfinished != true ? nil : order)
        var fields: [String: Any] = ["terminal": access.terminal, "action": action, "recorded": action == "confirm"]
        fields["id"] = previous?.id
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer " + access.token, forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("en", forHTTPHeaderField: "Accept-Language")
        do {
            request.httpBody = try JSONSerialization.data(withJSONObject: fields)
            let (bytes, response) = try await session.bytes(for: request, delegate: NoRedirect())
            let status = (response as? HTTPURLResponse)?.statusCode
            if status == 401 {
                self.access = nil
                unresolved = nil
                order = nil
                error = "Pair again to recover the current order."
                return
            }
            guard status == 200 else { throw URLError(.badServerResponse) }
            var data = Data()
            for try await byte in bytes {
                guard data.count < 16384 else { throw URLError(.dataLengthExceedsMaximum) }
                data.append(byte)
            }
            let next = try JSONDecoder().decode(RegisterOrder.self, from: data)
            guard next.valid(for: access, previous: previous) else { throw URLError(.badServerResponse) }
            unresolved = nil
            order = next
            error = ""
        } catch {
            unresolved = previous
            order = nil
            self.error = "Result unknown. Refresh this register before taking another payment."
        }
    }
}

struct SmartPOSView: View {
    let register: SmartPOS
    @State private var code = ""
    @State private var recorded = false

    var body: some View {
        GroupBox {
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Text("Nets SmartPOS • Pilot").font(.headline)
                    Spacer()
                    if let host = register.host {
                        Text(host).lineLimit(1).foregroundStyle(.secondary)
                        Button("Disconnect") { register.disconnect() }
                    }
                }
                if register.host == nil {
                    Text("Use a pairing code from a trusted server. A paired physical terminal can move real money. Never paste provider keys here.")
                    SecureField("Register pairing code", text: $code).textFieldStyle(.roundedBorder)
                    HStack {
                        Button("Connect") {
                            let input = code
                            code = ""
                            Task { await register.send("current", code: input) }
                        }.disabled(code.isEmpty)
                        Link("Server setup ↗", destination: URL(string: "https://github.com/beint-no/reai-apps/tree/main/tools/terminal-check")!)
                    }
                } else {
                    if let order = register.order {
                        HStack {
                            Text(order.live ? "LIVE" : "SIMULATION").bold().foregroundStyle(order.live ? Color.red : Color.secondary)
                            Text(order.terminal).monospaced()
                            if let scheme = order.scheme { Text(scheme) }
                        }
                        if let amount = order.amount, let operation = order.operation, let ref = order.reference {
                            Text("\(operation.capitalized) • NOK \(amount / 100).\(String(format: "%02d", amount % 100)) • \(ref)")
                                .font(.title3.bold()).textSelection(.enabled)
                        }
                        Text(order.headline)
                        if order.customer != nil || order.merchant != nil {
                            ScrollView {
                                VStack(alignment: .leading) {
                                    if let customer = order.customer { Text("Customer\n" + customer) }
                                    if let merchant = order.merchant { Text("Merchant\n" + merchant) }
                                }.font(.body.monospaced()).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
                            }.frame(height: 116)
                        }
                        if order.phase == .review {
                            Toggle("Order recorded and receipt issued", isOn: $recorded)
                        }
                    }
                    HStack {
                        if let order = register.order {
                            if order.phase == .ready {
                                action(order.live ? "Start live \(order.operation ?? "")" : "Start simulation", "start")
                            }
                            if order.phase == .review { action("Confirm", "confirm").disabled(!recorded) }
                            if [.ready, .pending, .unsupported, .review].contains(order.phase) {
                                action("Cancel order", "cancel")
                            }
                        }
                        action(register.order?.phase == .pending ? "Check result" : "Refresh",
                               register.order?.phase == .pending ? "check" : "current")
                    }
                }
                if register.busy { ProgressView().controlSize(.small) }
                if !register.error.isEmpty { Text(register.error) }
            }.disabled(register.busy).frame(maxWidth: .infinity, alignment: .leading).padding(12)
        }
        .onChange(of: register.order?.id) { recorded = false }
        .task(id: register.order?.phase) {
            guard let phase = register.order?.phase, [.pending, .settling, .verifying].contains(phase) else { return }
            while !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(2)) } catch { return }
                if !register.busy { await register.send("current") }
            }
        }
    }

    private func action(_ title: String, _ name: String) -> some View {
        Button(title) {
            recorded = false
            Task { await register.send(name) }
        }
    }
}
