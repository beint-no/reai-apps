import Foundation
import Observation

final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

private struct SimulatorKey: Decodable {
    let terminalId, username, password: String

    var valid: Bool {
        terminalId.wholeMatch(of: /t-19[0-9]{8}/) != nil &&
        username.wholeMatch(of: /npi_[A-Za-z0-9_-]{26}/) != nil &&
        password.wholeMatch(of: /nps_[A-Za-z0-9_-]{26}/) != nil
    }
}

struct Attempt: Codable {
    var id = UUID().uuidString
    let amount: Int
    let purchase: String?
    var decision: String?

    var operation: String { purchase == nil ? "purchase" : "refund" }
}

struct Transaction: Decodable {
    struct PaymentMethod: Decodable {
        let cardScheme: String?
        let pinRetryLimitExceeded: Bool?
    }

    let paymentMethodDetails: PaymentMethod?
    let terminalId, externalId, state, type: String
    let resultCode, currency, receiptDetailsCustomer: String?
    let requestedAmount, totalAmount, authorizedAmount, capturedAmount, tipAmount, surchargeAmount: Int?

    func matches(_ attempt: Attempt, terminal: String) -> Bool {
        guard terminalId == terminal, externalId == attempt.id, type == attempt.operation.uppercased(),
              requestedAmount == attempt.amount, currency == "NOK" else { return false }
        guard resultCode == "SUCCESS" else { return true }
        let tip = tipAmount ?? 0, fee = surchargeAmount ?? 0
        guard (0...999999999999).contains(tip), (0...999999999999).contains(fee),
              totalAmount == attempt.amount + tip + fee, authorizedAmount == totalAmount else { return false }
        return state == "AWAITING_CONFIRM" || capturedAmount == totalAmount
    }
}

private struct Reply: Decodable {
    struct Status: Decodable { let terminalId: String; let connected: Bool? }
    let status: Status?
    let transaction: Transaction?
}

@Observable @MainActor
final class Nexi {
    private var key: SimulatorKey?
    private let directory: URL
    private let decoder = JSONDecoder()
    private let session: URLSession
    private(set) var busy = false
    private(set) var attempt: Attempt?
    private(set) var transaction: Transaction?
    private(set) var message = ""
    var terminal: String? { key?.terminalId }
    var canConfirm: Bool {
        attempt?.decision == nil && transaction?.state == "AWAITING_CONFIRM" && transaction?.resultCode == "SUCCESS"
    }
    var refundable: Bool {
        attempt == nil && transaction?.type == "PURCHASE" && transaction?.resultCode == "SUCCESS"
    }

    init(directory: URL = URL.applicationSupportDirectory.appending(path: "ReAI Terminal Check")) {
        self.directory = directory
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.urlCredentialStorage = nil
        config.httpCookieStorage = nil
        config.timeoutIntervalForResource = 45
        session = URLSession(configuration: config)
    }

    private func post(_ path: String, _ fields: [String: Any], key: SimulatorKey) async throws -> Reply {
        var json = fields
        json["terminal_id"] = key.terminalId
        var request = URLRequest(url: URL(string: "https://api.npay.eu/pos/v1/" + path)!)
        request.httpMethod = "POST"
        request.httpBody = try JSONSerialization.data(withJSONObject: json)
        let auth = Data("\(key.username):\(key.password)".utf8).base64EncodedString()
        request.setValue("Basic " + auth, forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("en", forHTTPHeaderField: "Accept-Language")
        request.setValue("ReAITerminalCheck/1 (os:macOS)", forHTTPHeaderField: "User-Agent")
        let (data, response) = try await session.data(for: request, delegate: NoRedirect())
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        return try decoder.decode(Reply.self, from: data)
    }

    private func file(_ key: SimulatorKey) -> URL { directory.appending(path: key.terminalId + ".json") }

    func connect(_ text: String) async {
        guard !busy, key == nil else { return }
        guard let candidate = try? decoder.decode(SimulatorKey.self, from: Data(text.utf8)), candidate.valid else {
            message = "Copy the complete simulator JSON from Nexi. Only t-19 simulator IDs are accepted."
            return
        }
        busy = true
        defer { busy = false }
        do {
            let reply = try await post("terminal/status", [:], key: candidate)
            guard reply.status?.terminalId == candidate.terminalId, reply.status?.connected != false else {
                throw URLError(.cannotConnectToHost)
            }
            let path = file(candidate)
            if FileManager.default.fileExists(atPath: path.path) {
                let saved = try JSONDecoder().decode(Attempt.self, from: Data(contentsOf: path))
                guard (1...9999999999).contains(saved.amount), UUID(uuidString: saved.id) != nil else {
                    throw URLError(.cannotDecodeContentData)
                }
                attempt = saved
            }
            key = candidate
            message = attempt == nil ? "Ready for a test purchase" : "Unfinished test found. Resume the same attempt."
        } catch { message = "Cannot open simulator. Check Nexi credentials, connection and local storage." }
    }

    func disconnect() {
        guard !busy else { return }
        key = nil
        transaction = nil
        attempt = nil
        message = ""
    }

    func purchase(_ input: String) async {
        guard let value = Checkout.parse(input) else { return }
        await begin(Attempt(amount: NSDecimalNumber(decimal: value * 100).intValue, purchase: nil))
    }

    func refund() async {
        guard refundable, let sale = transaction, let amount = sale.capturedAmount else { return }
        await begin(Attempt(amount: amount, purchase: sale.externalId))
    }

    private func begin(_ next: Attempt) async {
        guard !busy, attempt == nil, let key else { return }
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try JSONEncoder().encode(next).write(to: file(key), options: .withoutOverwriting)
            attempt = next
            transaction = nil
            await resume()
        } catch { message = "Cannot save attempt. Check storage or reconnect to resume a pending test." }
    }

    // Save the decision before sending it. A lost response must never change it or create a second purchase.
    func resume(cancel: Bool = false) async {
        guard !busy, var current = attempt, let key else { return }
        busy = true
        defer { busy = false }
        do {
            if current.decision == nil && (cancel || canConfirm) {
                current.decision = cancel ? "ABORTED" : "SUCCESS"
                try JSONEncoder().encode(current).write(to: file(key), options: .atomic)
                attempt = current
            }
            let ids = ["external_id": current.id]
            var fields: [String: Any] = ids
            fields["requested_amount"] = current.amount
            fields["currency"] = "NOK"
            if let purchase = current.purchase {
                fields["original_purchase_external_id"] = purchase
                fields["original_purchase_terminal_id"] = key.terminalId
            }
            message = "Waiting for Nexi…"
            while true {
                let reply: Reply
                if let decision = current.decision {
                    let confirmation = try await post("transaction/confirm", ["external_id": current.id, "result_code": decision], key: key)
                    reply = decision == "SUCCESS" ? confirmation : try await post("transaction/get", ids, key: key)
                } else {
                    reply = try await post("transaction/" + current.operation, fields, key: key)
                }
                guard let result = reply.transaction, result.matches(current, terminal: key.terminalId) else {
                    throw URLError(.cannotParseResponse)
                }
                transaction = result
                if result.state == "PROCESSING", current.decision == nil {
                    try await Task.sleep(for: .seconds(1))
                    continue
                }
                guard let code = result.resultCode, !code.isEmpty else { throw URLError(.cannotParseResponse) }
                if result.state == "AWAITING_CONFIRM", current.decision == nil {
                    if code == "SUCCESS" {
                        message = "Review the test \(current.operation) before confirming."
                        return
                    }
                    current.decision = code
                    try JSONEncoder().encode(current).write(to: file(key), options: .atomic)
                    attempt = current
                    continue
                }
                guard ["CONFIRMED", "COMMITTED"].contains(result.state),
                      (code == "SUCCESS") == (current.decision == "SUCCESS") else { throw URLError(.cannotParseResponse) }
                try FileManager.default.removeItem(at: file(key))
                attempt = nil
                message = "Test \(current.operation) • \(code) • \(result.state)"
                return
            }
        } catch { message = "Result unresolved. Resume with the same ID before starting another test." }
    }
}
