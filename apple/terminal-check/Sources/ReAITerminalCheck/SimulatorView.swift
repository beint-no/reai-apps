import AppKit
import SwiftUI

struct SimulatorView: View {
    let nexi: Nexi
    @State private var amount = "1000.02"

    private let cases = [
        "Two-second delay", "Instant approval", "Rejected", "Customer cancelled", "Card removed", "Issuer error",
        "Internal error", "Network error", "Card refused", "Contactless with PIN", "Verified contactless",
        "Chip without PIN", "Chip with PIN", "Stripe with signature", "Stripe with PIN", "Alternate chip",
        "Tip", "Surcharge", "Currency conversion", "30-second delay", "Loyalty"
    ]

    var body: some View {
        GroupBox {
            VStack(alignment: .leading, spacing: 13) {
                HStack {
                    Text("Nexi POS API").font(.headline)
                    Spacer()
                    if let terminal = nexi.terminal {
                        Text(terminal).monospaced()
                        Button("Disconnect") { nexi.disconnect() }
                    }
                }
                if nexi.terminal == nil {
                    Text("Test SmartPOS purchases and refunds online without a card. The P300 and N950 use this API. Ingenico Viking uses a separate protocol.")
                    Link("1. Create a simulator on Nexi’s site ↗",
                         destination: URL(string: "https://developer.npay.eu/nexi-pos-api/docs/getting-started/#creating-a-simulator")!)
                    Text("2. Copy the complete JSON block. Keep it private to resume this simulator later.")
                    Button("Paste JSON and connect") {
                        let input = NSPasteboard.general.string(forType: .string) ?? ""
                        Task { await nexi.connect(input) }
                    }.keyboardShortcut("v", modifiers: .command).buttonStyle(.borderedProminent)
                    Text("Only simulator credentials and test requests go to Nexi. Credentials stay in memory. The app saves unfinished test IDs, amounts and decisions locally.")
                        .foregroundStyle(.secondary)
                } else {
                    if nexi.attempt == nil {
                        HStack {
                            Text("NOK")
                            TextField("Amount", text: $amount).textFieldStyle(.roundedBorder).frame(width: 100)
                            Menu("Scenarios") {
                                ForEach(cases.indices, id: \.self) { index in
                                    Button(cases[index]) { amount = String(format: "1000.%02d", index + 1) }
                                }
                            }.frame(width: 112)
                            Button("Test purchase") { Task { await nexi.purchase(amount) } }
                                .disabled(Checkout.parse(amount) == nil).buttonStyle(.borderedProminent)
                            if nexi.refundable {
                                Button("Full refund") { Task { await nexi.refund() } }
                            }
                        }
                    } else if nexi.canConfirm {
                        HStack {
                            Button("Confirm test") { Task { await nexi.resume() } }.buttonStyle(.borderedProminent)
                            Button("Cancel test") { Task { await nexi.resume(cancel: true) } }
                        }
                    } else if !nexi.busy {
                        Button("Resume test") { Task { await nexi.resume() } }
                    }
                    if let id = nexi.attempt?.id ?? nexi.transaction?.externalId {
                        Text(id).font(.caption.monospaced()).foregroundStyle(.secondary).textSelection(.enabled)
                    }
                }
                HStack {
                    if nexi.busy { ProgressView().controlSize(.small) }
                    Text(nexi.message).fontWeight(.medium)
                }
                if let result = nexi.transaction {
                    if let total = result.totalAmount {
                        HStack {
                            Text("Total \(nok(total))").bold()
                            if let tip = result.tipAmount { Text("Tip \(nok(tip))") }
                            if let fee = result.surchargeAmount { Text("Surcharge \(nok(fee))") }
                        }
                    }
                    if let details = result.paymentMethodDetails {
                        if let scheme = details.cardScheme, scheme.wholeMatch(of: /[A-Z_]{1,32}/) != nil {
                            Text("Simulated card network • \(scheme == "BANKAXEPT" ? "BankAxept" : scheme)")
                        }
                        if details.pinRetryLimitExceeded == true {
                            Text("PIN retry limit reached. Check the mandatory text on the customer receipt.")
                        }
                    }
                    if let receipt = result.receiptDetailsCustomer {
                        Divider()
                        ScrollView {
                            Text(receipt).font(.caption.monospaced()).textSelection(.enabled)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                }
            }.frame(maxWidth: .infinity, alignment: .leading).padding(12)
        }.disabled(nexi.busy)
    }

    private func nok(_ amount: Int) -> String { String(format: "NOK %.2f", Double(amount) / 100) }
}
