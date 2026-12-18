import Foundation

struct Checkout {
    enum Stage { case ready, pending, unknown, approved, declined }
    private(set) var stage = Stage.ready
    private(set) var amount = ""
    private(set) var attempt = ""

    static func parse(_ input: String) -> Decimal? {
        guard input.wholeMatch(of: /[0-9]{1,8}([.,][0-9]{1,2})?/) != nil,
              let value = Decimal(string: input.replacing(",", with: "."), locale: Locale(identifier: "en_US_POSIX")),
              value > 0 else { return nil }
        return value
    }

    mutating func begin(_ input: String) {
        guard stage == .ready, let value = Self.parse(input) else { return }
        amount = value.formatted(.currency(code: "NOK").locale(Locale(identifier: "en_NO")))
        attempt = String(UUID().uuidString.prefix(8))
        stage = .pending
    }

    mutating func resolve(_ result: Stage) {
        guard stage == .pending || stage == .unknown else { return }
        stage = result
    }
}
