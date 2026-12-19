import Network
import SwiftUI

struct PrinterStatus {
    let summary: String
    let detail: String
    let bytes: String

    init?(_ replies: [UInt8]) {
        guard replies.count == 4, replies.allSatisfy({ $0 & 0x93 == 0x12 }) else { return nil }
        let printer = replies[0], offline = replies[1], errors = replies[2], roll = replies[3]
        // Each paper sensor occupies a pair of bits. Mixed values are undefined.
        guard [0, 12].contains(roll & 12), [0, 96].contains(roll & 96) else { return nil }
        var issues = [String]()
        if errors & 32 != 0 { issues.append("Unrecoverable error. Turn off the printer and contact service.") }
        if errors & 8 != 0 { issues.append("Check the cutter.") }
        if offline & 4 != 0 { issues.append("Close the cover.") }
        if roll & 96 != 0 || offline & 32 != 0 { issues.append("Replace the paper roll.") }
        else if roll & 12 != 0 { issues.append("Paper low. Have a spare roll ready.") }
        if printer & 64 != 0 || offline & 8 != 0 { issues.append("Release the feed button.") }
        if errors & 4 != 0 { issues.append("Recoverable printer error.") }
        if errors & 64 != 0 { issues.append("Waiting for automatic recovery.") }
        if offline & 64 != 0 && errors == 0x12 { issues.append("Check the printer error indicator.") }
        if printer & 32 != 0 { issues.append("Waiting for online recovery.") }
        summary = printer & 0x28 != 0 ? "Printer offline" : issues.isEmpty ? "Printer online" : "Check printer"
        detail = issues.isEmpty ? (printer & 8 != 0 ? "Check the printer controls." : "No faults reported by available sensors.")
            : issues.joined(separator: " ")
        bytes = replies.map { String(format: "%02X", $0) }.joined(separator: " ")
    }
}

@MainActor @Observable
final class PrinterCheck {
    private var connection: NWConnection?
    private var timeout: Task<Void, Never>?
    private(set) var status: PrinterStatus?
    private(set) var lastOpen: Bool?
    private(set) var levels: [Bool] = []
    private(set) var error = ""
    private var checkedAt = Date.now
    var active: Bool { connection != nil }

    var signal: String { levels.map { $0 ? "HIGH" : "LOW" }.joined(separator: " → ") }

    func report(drawer: Bool) -> String? {
        guard !active else { return nil }
        var lines = ["ReAI Terminal Check • macOS", checkedAt.ISO8601Format(),
                     drawer ? "ESC/POS drawer • TCP 9100" : "ESC/POS printer • TCP 9100"]
        if !error.isEmpty { lines.append(error) }
        else if drawer && levels.count == 3 {
            lines += ["Pin 3 • closed → open → closed: " + signal, instruction, "Status only. No pulse sent."]
        } else if !drawer, let status {
            lines += [status.summary, status.detail, "DLE EOT 1–4: " + status.bytes]
        } else { return nil }
        return lines.joined(separator: "\n")
    }

    var instruction: String {
        switch levels.count {
        case 0: "1. Close the test drawer."
        case 1: "2. Open the drawer manually and leave it open."
        case 2: "3. Close the drawer again."
        default: lastOpen.map { $0 ? "Last reading • Open" : "Last reading • Closed" }
            ?? "Sensor verified. Read again to check the current position."
        }
    }

    func reset(_ reason: String = "") {
        stop()
        status = nil
        lastOpen = nil
        levels.removeAll()
        error = reason
    }

    private func stop() {
        timeout?.cancel()
        timeout = nil
        connection?.cancel()
        connection = nil
    }

    func read(_ address: String, drawer: Bool) {
        guard !active else { return }
        checkedAt = .now
        guard let ip = privateAddress(address), !registerAddresses().contains(address) else {
            reset("Enter the private IPv4 address of a separate test printer.")
            return
        }
        error = ""
        status = nil
        lastOpen = nil
        let socket = NWConnection(host: .ipv4(ip), port: 9100, using: .tcp)
        connection = socket
        socket.start(queue: .main)
        request(socket, drawer: drawer, replies: [])
        timeout = Task { [weak self] in
            try? await Task.sleep(for: .seconds(4))
            guard !Task.isCancelled, let self, self.connection === socket else { return }
            self.reset("Incomplete status after four seconds. Check TCP 9100 and real-time status support.")
        }
    }

    // Epson DLE EOT. Wait for one status byte before sending the next query.
    private func request(_ socket: NWConnection, drawer: Bool, replies: [UInt8]) {
        let command = Data([0x10, 0x04, UInt8(replies.count + 1)])
        socket.send(content: command, completion: .contentProcessed { [weak self] error in
            if error != nil {
                Task { @MainActor in
                    guard let self, self.connection === socket else { return }
                    self.reset("Cannot reach the printer. Check the address and TCP 9100.")
                }
                return
            }
            socket.receive(minimumIncompleteLength: 1, maximumLength: 2) { [weak self] data, _, _, error in
                Task { @MainActor in
                    guard let self, self.connection === socket else { return }
                    guard error == nil, data?.count == 1, let byte = data?.first, byte & 0x93 == 0x12 else {
                        self.reset("Invalid or incomplete ESC/POS status. Check the printer model and connection.")
                        return
                    }
                    let received = replies + [byte]
                    if !drawer && received.count < 4 {
                        self.request(socket, drawer: false, replies: received)
                        return
                    }
                    self.stop()
                    if drawer { self.record(byte) }
                    else if let result = PrinterStatus(received) { self.status = result }
                    else { self.reset("Unrecognized paper sensor status. Check the roll manually.") }
                }
            }
        })
    }

    func record(_ byte: UInt8) {
        guard byte & 0x93 == 0x12, byte & 0x28 == 0 else {
            reset("Invalid or offline printer status. Run the receipt printer check.")
            return
        }
        let high = byte & 4 != 0
        if levels.count == 3 {
            lastOpen = high != levels.first
            return
        }
        guard levels.last != high else {
            reset("No change on pin 3. Check the sensor, cable and drawer position, then start again.")
            return
        }
        levels.append(high)
    }
}

struct PrinterView: View {
    @State private var address = ""
    @State private var copied = false
    let check: PrinterCheck
    let drawer: Bool

    var body: some View {
        GroupBox {
            VStack(alignment: .leading, spacing: 14) {
                Text(drawer ? "Drawer sensor • ESC/POS" : "Receipt printer • ESC/POS").font(.headline)
                Text(drawer
                    ? "Use a dedicated network printer with drawer feedback on pin 3 and no external buzzer. This only reads status. It cannot block checkout or record openings."
                    : "Use a dedicated Ethernet or Wi-Fi printer that supports Epson real-time status. This reads the printer once without printing or changing settings.")
                    .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                HStack {
                    Text("Printer IP")
                    TextField("192.168.1.40", text: $address)
                        .textFieldStyle(.roundedBorder).frame(width: 162)
                        .disabled(check.active).onChange(of: address) { check.reset() }
                    Text("TCP 9100").foregroundStyle(.secondary)
                }
                if drawer { Text(check.instruction).fontWeight(.medium) }
                HStack {
                    Button(drawer ? "Read sensor" : "Check printer") { copied = false; check.read(address, drawer: drawer) }
                        .buttonStyle(.borderedProminent).disabled(address.isEmpty || check.active)
                    Button(check.active ? "Stop" : "Reset") { check.reset() }
                    if check.active { ProgressView().controlSize(.small) }
                    if drawer { Text(check.signal).monospaced() }
                }
                if let status = check.status {
                    Divider()
                    Text(status.summary).fontWeight(.semibold)
                    Text(status.detail).fixedSize(horizontal: false, vertical: true)
                    Text("DLE EOT 1–4   " + status.bytes).monospaced().foregroundStyle(.secondary).textSelection(.enabled)
                }
                if !check.error.isEmpty { Text(check.error) }
                if let report = check.report(drawer: drawer) {
                    Button(copied ? "Copied" : "Copy report") {
                        NSPasteboard.general.clearContents()
                        copied = NSPasteboard.general.setString(report, forType: .string)
                    }.help("Copies the status and time without your printer address.")
                }
            }.frame(maxWidth: .infinity, alignment: .leading).padding(12)
        }.onChange(of: drawer) { check.reset() }.onDisappear { check.reset() }
    }
}
