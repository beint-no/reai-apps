import SwiftUI
import ReAIUpdates
import AppKit

@main
struct TerminalCheckApp: App {
    @StateObject private var updater: AppUpdater
    private let probe: Probe
    private let simulator: Nexi
    private let smartPOS: SmartPOS
    private let printer: PrinterCheck

    init() {
        let probe = Probe(), simulator = Nexi(), smartPOS = SmartPOS(), printer = PrinterCheck()
        self.probe = probe
        self.simulator = simulator
        self.smartPOS = smartPOS
        self.printer = printer
        _updater = StateObject(wrappedValue: AppUpdater {
            !probe.active && !printer.active && !simulator.busy && simulator.attempt == nil
                && !smartPOS.busy && smartPOS.host == nil
        })
    }

    var body: some Scene {
        Window("ReAI Terminal Check", id: "check") {
            CheckView(smartPOS: smartPOS, simulator: simulator, probe: probe, printer: printer, updater: updater)
        }
        .windowResizability(.contentSize)
        .commands {
            CommandGroup(after: .appInfo) {
                Button("Check for Updates…") { updater.check() }.disabled(!updater.available)
            }
        }
    }
}

struct CheckView: View {
    private enum Mode { case intro, smartPOS, ethernet, serial, printer, drawer, simulator, cloud, demo }
    @State private var mode = Mode.intro
    let smartPOS: SmartPOS
    let simulator: Nexi
    let probe: Probe
    let printer: PrinterCheck
    @ObservedObject var updater: AppUpdater
    @State private var addresses = registerAddresses()
    @State private var register = ""
    @State private var terminal = ""
    @State private var port = "9600"
    @State private var amount = "499.95"
    @State private var sale = Checkout()
    @State private var copied = false

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack(spacing: 14) {
                Image(nsImage: NSApplication.shared.applicationIconImage).resizable().frame(width: 52, height: 52)
                VStack(alignment: .leading, spacing: 4) {
                    Text("Terminal Check").font(.title.bold())
                    Text("Choose your hardware or try a simulated payment.").foregroundStyle(.secondary)
                }
                Spacer()
                Button("Check for Updates…") { updater.check() }.disabled(!updater.available)
            }
            Picker("Hardware", selection: $mode) {
                Text("Select hardware or a test").tag(Mode.intro)
                Divider()
                Text("Nets SmartPOS • P300 / N950").tag(Mode.smartPOS)
                Text("Verifone / Nets Viking • Ethernet").tag(Mode.ethernet)
                Text("Ingenico Viking • RS-232").tag(Mode.serial)
                Text("Receipt printer • ESC/POS").tag(Mode.printer)
                Text("Cash drawer • Network printer").tag(Mode.drawer)
                Divider()
                Text("Nexi simulator").tag(Mode.simulator)
                Text("Cloud connectivity").tag(Mode.cloud)
                Text("Offline demo").tag(Mode.demo)
            }.disabled(probe.active || printer.active || simulator.busy || smartPOS.busy)
                .onChange(of: mode) { smartPOS.disconnect() }
            switch mode {
            case .intro:
                GroupBox {
                    VStack(alignment: .leading, spacing: 12) {
                        Text("No terminal connected?").font(.headline)
                        Text("Test this Mac’s local connection or try a purchase and refund without a card.")
                        HStack {
                            Button("Run self-test") { run(true) }.disabled(probe.active)
                            Button("Nexi simulator") { mode = .simulator }.disabled(probe.active)
                        }
                        if probe.active || !probe.report.isEmpty {
                            Text(probe.title).fontWeight(.medium)
                            Text(probe.detail).foregroundStyle(.secondary)
                        }
                    }.frame(maxWidth: .infinity, alignment: .leading).padding(12)
                }
            case .smartPOS: SmartPOSView(register: smartPOS)
            case .ethernet:
                GroupBox {
                    VStack(alignment: .leading, spacing: 14) {
                        HStack {
                            Text("Register connection").font(.headline)
                            Spacer()
                            Button("Run self-test") { run(true) }.disabled(probe.active)
                        }
                        Text("For test terminals that call the register over TCP, such as Verifone or Nets Viking in Ethernet mode. Match the ECR port. Leave live tills connected.")
                            .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                        HStack(alignment: .bottom, spacing: 12) {
                            VStack(alignment: .leading, spacing: 5) {
                                Text("Register IP").fontWeight(.medium)
                                HStack {
                                    Picker("Register IP", selection: $register) {
                                        if addresses.isEmpty { Text("No private IP").tag("") }
                                        ForEach(addresses, id: \.self) { Text($0).tag($0) }
                                    }.labelsHidden().frame(width: 162)
                                    Button("Refresh", systemImage: "arrow.clockwise") { refresh() }.labelStyle(.iconOnly)
                                }
                            }
                            VStack(alignment: .leading, spacing: 5) {
                                Text("Terminal IP").fontWeight(.medium)
                                TextField("192.168.1.30", text: $terminal)
                            }
                            VStack(alignment: .leading, spacing: 5) {
                                Text("ECR port").fontWeight(.medium)
                                TextField("9600", text: $port)
                            }.frame(width: 88)
                        }.disabled(probe.active).textFieldStyle(.roundedBorder)
                        HStack {
                            if probe.active {
                                Button("Stop listening") { probe.stop() }
                            } else {
                                Button("Start listening") { run(false) }.buttonStyle(.borderedProminent)
                                    .disabled(register.isEmpty || terminal.isEmpty)
                            }
                            Text("TCP only • 60 seconds").foregroundStyle(.secondary)
                            Spacer()
                            Button(copied ? "Copied" : "Copy report") {
                                NSPasteboard.general.clearContents()
                                copied = NSPasteboard.general.setString(probe.report, forType: .string)
                            }.disabled(probe.report.isEmpty).help("Includes the test IP addresses, port and time.")
                        }
                        Divider()
                        HStack(alignment: .top, spacing: 10) {
                            if probe.active { ProgressView().controlSize(.small) }
                            else {
                                Image(systemName: probe.passed ? "checkmark.circle.fill" : "info.circle")
                                    .foregroundStyle(probe.passed ? Color.green : Color.secondary)
                            }
                            VStack(alignment: .leading, spacing: 4) {
                                Text(probe.title).fontWeight(.semibold)
                                Text(probe.detail).foregroundStyle(.secondary).textSelection(.enabled)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }.frame(maxWidth: .infinity, minHeight: 54, alignment: .topLeading)
                    }.padding(12)
                }
            case .serial: SerialView()
            case .cloud: CloudView()
            case .printer, .drawer: PrinterView(check: printer, drawer: mode == .drawer)
            case .simulator: SimulatorView(nexi: simulator)
            case .demo:
                GroupBox {
                    VStack(alignment: .leading, spacing: 12) {
                        Text("Offline checkout demo").font(.headline)
                        Text("Simulate the cashier’s next step. Nothing is sent to a terminal.").foregroundStyle(.secondary)
                        HStack {
                            if sale.stage == .ready {
                                Text("NOK")
                                TextField("Amount", text: $amount).textFieldStyle(.roundedBorder).frame(width: 110)
                                Button("Simulate purchase") { sale.begin(amount) }.disabled(!validAmount)
                                if !validAmount { Text("Use a positive amount with up to two decimals.").font(.caption) }
                            } else {
                                Text(sale.amount).font(.title3.bold()).monospacedDigit()
                                Spacer()
                                Text("Attempt \(sale.attempt)").font(.callout.monospaced()).foregroundStyle(.secondary)
                            }
                        }
                        HStack {
                            switch sale.stage {
                            case .ready: Text("Try losing a reply to see how a double charge is avoided.").foregroundStyle(.secondary)
                            case .pending:
                                Button("Approve") { sale.resolve(.approved) }
                                Button("Decline") { sale.resolve(.declined) }
                                Button("Lose reply") { sale.resolve(.unknown) }
                            case .unknown:
                                Text("Unknown • Retry blocked")
                                Spacer()
                                Button("Late approval") { sale.resolve(.approved) }
                                Button("Late decline") { sale.resolve(.declined) }
                            case .approved, .declined:
                                Text(sale.stage == .approved ? "Simulated approval" : "Simulated decline").fontWeight(.medium)
                                Spacer()
                                Button("New demo") { sale = Checkout() }
                            }
                        }.frame(height: 26)
                    }.frame(maxWidth: .infinity, alignment: .leading).padding(12)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(22).frame(width: 670, height: 570, alignment: .top)
        .onAppear { refresh() }
        .onDisappear { probe.stop() }
    }

    private var validAmount: Bool {
        Checkout.parse(amount) != nil
    }

    private func refresh() {
        addresses = registerAddresses()
        if !addresses.contains(register) { register = addresses.first ?? "" }
    }

    private func run(_ selfTest: Bool) {
        copied = false
        probe.start(register: register, terminal: terminal.trimmingCharacters(in: .whitespaces),
                    port: port, selfTest: selfTest)
    }
}

private struct SerialView: View {
    @State private var ports = ""

    var body: some View {
        GroupBox {
            VStack(alignment: .leading, spacing: 14) {
                Text("Serial adapters").font(.headline)
                Text("For serial setups such as Ingenico Lane/3000 with Nets Viking. Leave live tills connected. Listing ports won’t open them or send any commands.")
                Button("List serial ports") { listPorts() }
                Text("A port identifies a possible adapter only. Nets Viking payments require a supplier-enabled integration such as BAXI.").foregroundStyle(.secondary)
                ScrollView {
                    Text(ports).font(.body.monospaced()).textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }.padding(12)
        }
    }

    private func listPorts() {
        do {
            let names = try FileManager.default.contentsOfDirectory(atPath: "/dev")
                .filter { $0.hasPrefix("cu.") && !["cu.debug-console", "cu.Bluetooth-Incoming-Port"].contains($0) }
                .sorted().map { "/dev/" + $0 }
            ports = names.isEmpty ? "No serial adapters found" : names.joined(separator: "\n")
        } catch { ports = "Cannot list serial ports" }
    }
}
