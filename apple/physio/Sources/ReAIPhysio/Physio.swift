import AppKit
import SwiftUI
import UniformTypeIdentifiers

@main
struct Physio: App {
    @State private var practice = FileManager.default.fileExists(atPath: PracticeStore.file.path)
    var body: some Scene {
        Window("ReAI Physio", id: "physio") {
            Group {
                if practice { PracticeView { practice = false } }
                else { Workspace { practice = true } }
            }
                .frame(minWidth: 930, minHeight: 670)
                .tint(ocean)
        }.defaultSize(width: 1160, height: 810)
    }
}

let ocean = Color(red: 0.03, green: 0.45, blue: 0.41)

struct Workspace: View {
    let openPractice: () -> Void
    @State private var record = Journal.examples()
    @State private var store: Store?
    @State private var failed = false
    @State private var error = ""
    @State private var selection = 0
    @State private var selectedID: UUID?
    private var visit: Int {
        let visits = record.cases[selection].visits
        return visits.firstIndex { $0.id == selectedID } ?? visits.count - 1
    }
    @State private var search = ""
    @State private var summary = false
    @State private var month = Date.now
    @State private var showReset = false

    var body: some View {
        HStack(spacing: 0) {
            sidebar
            Divider()
            VStack(spacing: 0) {
                HStack {
                    Label("Preview  ·  Fictional cases only", systemImage: "testtube.2").fontWeight(.semibold)
                    Text("Never enter real patient data.")
                    Spacer()
                    Label(failed ? "Changes not saved" : "On this Mac", systemImage: failed ? "exclamationmark.triangle" : "lock")
                }.font(.callout).padding(.horizontal, 24).padding(.vertical, 12).background(.orange.opacity(0.12))
                if failed {
                    Text("Local save failed. Export your demo before quitting.").foregroundStyle(.red)
                }
                ScrollView {
                    if summary { totals.padding(26) }
                    else {
                        VisitPage(person: $record.cases[selection], selectedID: $selectedID, schedule: schedule)
                            .padding(25).id(record.cases[selection].visits[visit].id)
                    }
                }.id(summary).frame(maxWidth: .infinity)
            }.background(Color(nsColor: .windowBackgroundColor))
        }
        .onAppear {
            guard store == nil, !failed else { return }
            do {
                let disk = try Store()
                record = try disk.load()
                store = disk
                selectedID = nil
            } catch {
                failed = true
                self.error = "Could not open the local demo. Files were left untouched. This session is temporary."
            }
        }
        .onChange(of: record) {
            guard let store else { return }
            do { try store.save(record); failed = false } catch { failed = true }
        }
        .alert("ReAI Physio", isPresented: Binding(get: { !error.isEmpty }, set: { if !$0 { error = "" } })) {
            Button("OK") {}
        } message: { Text(error) }
        .alert("Replace all demo visits with fresh examples?", isPresented: $showReset) {
            Button("Cancel", role: .cancel) {}
            Button("Reset", role: .destructive) {
                selection = 0
                selectedID = nil
                record = .examples()
                search = ""
                month = .now
                summary = false
            }
        } message: { Text("This discards your local changes. Export the journal first to keep a copy.") }
    }

    private var sidebar: some View {
        VStack(alignment: .leading, spacing: 17) {
            Label("Physio", systemImage: "figure.run").font(.title.bold()).foregroundStyle(ocean)
            TextField("Find a case", text: $search).textFieldStyle(.roundedBorder)
            Text("CASELOAD").font(.caption.bold()).tracking(1.3).foregroundStyle(.secondary)
            ScrollView {
                ForEach(record.cases.indices, id: \.self) { i in
                    let person = record.cases[i]
                    if search.isEmpty || (person.name + " " + person.focus).localizedCaseInsensitiveContains(search) {
                        Button {
                            selection = i
                            selectedID = nil
                            summary = false
                        } label: {
                            HStack(spacing: 10) {
                                Text(person.name.split(separator: " ").map { String($0.prefix(1)) }.joined())
                                    .font(.callout.bold()).frame(width: 35, height: 35).background(ocean.opacity(0.14), in: Circle())
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(person.name).fontWeight(.semibold)
                                    Text(person.focus).foregroundStyle(.secondary).font(.callout)
                                }
                                Spacer()
                                if person.visits.last?.finalized == nil {
                                    Image(systemName: "square.and.pencil").foregroundStyle(ocean)
                                }
                            }.padding(11).background(selection == i && !summary ? ocean.opacity(0.13) : .clear, in: .rect(cornerRadius: 11))
                                .contentShape(.rect)
                        }.buttonStyle(.plain)
                    }
                }
            }
            Divider()
            Button("Private practice…", action: openPractice).foregroundStyle(ocean).bold()
            Button("Monthly summary", systemImage: "chart.bar.doc.horizontal") { summary = true }
                .foregroundStyle(summary ? ocean : Color.primary)
            Button("Export journal…", systemImage: "square.and.arrow.up") {
                save("Physio-demo", .json) { try record.export() }
            }
            Button("Reset demo…", systemImage: "arrow.counterclockwise") { showReset = true }.foregroundStyle(.secondary)
        }.buttonStyle(.plain).padding(20).frame(width: 242).background(.background)
    }

    private func schedule(_ time: Date, editing: Bool) -> Bool {
        var updated = record
        let latest = updated.cases[selection].visits.last!
        guard editing == (latest.finalized == nil) else { return false }
        if record.cases[selection].visits.contains(where: { $0.finalized != nil && $0.start >= time }) ||
            record.cases.flatMap(\.visits).contains(where: {
                (!editing || $0.id != latest.id) && abs($0.start.timeIntervalSince(time)) < 1800
            }) {
            return false
        }
        if editing {
            updated.cases[selection].visits[visit].start = time
        } else {
            updated.cases[selection].visits.append(Visit(start: time))
        }
        record = updated
        selectedID = nil
        return true
    }

    private var totals: some View {
        VStack(alignment: .leading, spacing: 20) {
            Text("Monthly summary").font(.largeTitle.bold())
            HStack {
                Button("Previous", systemImage: "chevron.left") { moveMonth(-1) }
                Text(month.formatted(.dateTime.month(.wide).year())).font(.title2.bold()).frame(width: 175)
                Button("Next", systemImage: "chevron.right") { moveMonth(1) }
            }
            Text("Finalized demo visits by treatment month. Payments are assumed to occur at the visit. No claims or entries are sent.")
            VStack(spacing: 14) {
                ForEach(record.monthlyTotals(month), id: \.0) { row in
                    HStack {
                        Text(row.0)
                        Spacer()
                        Text("\(row.1) kr").monospacedDigit()
                    }.font(row.0 == "Revenue" ? .title2.bold() : .body)
                    if row.0 == "Revenue" { Divider() }
                }
            }.panel()
            Button("Export totals as CSV…") {
                save("Physio-summary", .commaSeparatedText) { Data(record.csv(month).utf8) }
            }.buttonStyle(.borderedProminent)
            Text("The CSV contains only month, category and amount. The separate journal export includes all notes as plain text.").foregroundStyle(.secondary)
        }
    }

    private func moveMonth(_ offset: Int) {
        if let next = Calendar.current.date(byAdding: .month, value: offset, to: month) { month = next }
    }

    private func save(_ name: String, _ type: UTType, data: () throws -> Data) {
        let panel = NSSavePanel()
        panel.allowedContentTypes = [type]
        panel.nameFieldStringValue = name
        panel.message = type == .json ? "Unencrypted demo export including all notes." : "Demo totals only. No names or notes."
        guard panel.runModal() == .OK, let url = panel.url else { return }
        do { try data().write(to: url, options: .atomic) } catch { self.error = "Could not export this file." }
    }
}

extension View {
    func panel() -> some View {
        padding(18).background(.background, in: .rect(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(.primary.opacity(0.08)))
    }
}
