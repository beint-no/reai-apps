import SwiftUI
import Foundation
import Charts

struct VisitPage: View {
    @Binding var person: CaseFile
    @Binding var selectedID: UUID?
    private var index: Int {
        person.visits.firstIndex { $0.id == selectedID } ?? person.visits.count - 1
    }
    let schedule: (Date, Bool) -> Bool
    @State private var conflict = false
    @State private var addition = ""
    @State private var confirm = false
    @State private var booking = false
    @State private var time = Calendar.current.date(byAdding: .day, value: 7, to: Date.now)!
    private var note: Visit { person.visits[index] }
    private var draft: Binding<Visit> { $person.visits[index] }
    private var latest: Visit { person.visits[person.visits.count - 1] }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 7) {
                    Text(person.focus.uppercased()).font(.caption.bold()).tracking(1.4).foregroundStyle(ocean)
                    Text(person.name).font(.largeTitle.bold())
                    Text(person.goal).font(.title3).foregroundStyle(.secondary)
                }
                Spacer()
                Button(note.finalized == nil ? "Reschedule" : "New visit") {
                    time = note.finalized == nil ? note.start : Calendar.current.date(byAdding: .day, value: 7, to: Date.now)!
                    conflict = false
                    booking = true
                }
                .disabled(note.finalized != nil && latest.finalized == nil)
            }
            if booking {
                VStack(alignment: .leading, spacing: 8) {
                    HStack(spacing: 12) {
                        Text("Visit · 30 min").font(.headline)
                        DatePicker("Start", selection: $time)
                        Spacer()
                        Button("Cancel") { booking = false }
                        Button("Save time") {
                            let start = Calendar.current.dateInterval(of: .minute, for: time)?.start ?? time
                            conflict = !schedule(start, note.finalized == nil)
                            booking = conflict
                        }.buttonStyle(.borderedProminent)
                    }
                    if conflict { Text("Choose a free 30-minute slot after the last visit.").foregroundStyle(.red) }
                }.panel()
            }
            HStack(spacing: 15) {
                metric("Pain", \.pain, .orange)
                metric("Function", \.function, ocean)
            }
            HStack {
                Picker("Visit", selection: Binding(get: { note.id }, set: { selectedID = $0 })) {
                    ForEach(person.visits.reversed()) { v in
                        Text("\(v.start.formatted(date: .abbreviated, time: .shortened)) · \(v.finalized == nil ? "Draft" : "Final")").tag(v.id)
                    }
                }.fixedSize()
                Spacer()
                Text("Visit \(index + 1) of \(person.visits.count)").foregroundStyle(.secondary)
            }
            if index > 0 {
                Label("Previous plan   " + person.visits[index - 1].plan, systemImage: "clock.arrow.circlepath")
                    .foregroundStyle(.secondary).textSelection(.enabled)
            }
            VStack(alignment: .leading, spacing: 14) {
                HStack(alignment: .top, spacing: 18) {
                    field("Symptoms & activity", "What has changed?", draft.report)
                    field("Examination", "Range of motion, strength, tests", draft.findings)
                }
                HStack(alignment: .top, spacing: 18) {
                    field("Assessment", "Progress and limitations", draft.assessment)
                    field("Plan & home exercises", "Agreed activities and next review", draft.plan)
                }
                Divider()
                HStack {
                    amount("Patient", draft.patient)
                    amount("Helfo", draft.helfo)
                    Picker("Patient payment", selection: draft.payment) {
                        ForEach(["Card", "Vipps", "Cash", "Outstanding"], id: \.self) { Text($0) }
                    }.labelsHidden().fixedSize()
                }.disabled(note.finalized != nil)
            }.panel()
            if let finalized = note.finalized {
                Label("Finalized \(finalized.formatted()) · Demo therapist", systemImage: "lock.fill").foregroundStyle(.secondary)
                ForEach(Array(note.additions.enumerated()), id: \.offset) { _, item in
                    Text("\(item.date.formatted()) · \(item.text)").textSelection(.enabled)
                }
                HStack {
                    TextField("Dated correction or addition", text: $addition, axis: .vertical).textFieldStyle(.roundedBorder)
                    Button("Add note") {
                        person.visits[index].additions.append(Addendum(date: .now, text: addition))
                        addition = ""
                    }.disabled(addition.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            } else {
                HStack {
                    Text(note.start > .now ? "Scheduled visit" : note.ready ? "Finalizing locks the original note." : "Complete all four note fields to finalize.")
                        .foregroundStyle(.secondary)
                    Spacer()
                    Button("Finalize visit") { confirm = true }
                        .disabled(!note.ready).buttonStyle(.borderedProminent).controlSize(.large)
                }
                .alert("Finalize this demo visit?", isPresented: $confirm) {
                    Button("Cancel", role: .cancel) {}
                    Button("Finalize") { if note.ready { person.visits[index].finalized = .now } }
                } message: { Text("The original note and amounts will be locked. You can append a dated correction.") }
            }
        }
    }

    private func field(_ title: String, _ placeholder: String, _ text: Binding<String>) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.headline)
            if note.finalized == nil {
                TextEditor(text: text).font(.body).frame(minHeight: 62)
                    .padding(7).overlay(RoundedRectangle(cornerRadius: 7).stroke(.secondary.opacity(0.28)))
                    .help(placeholder)
            } else {
                Text(text.wrappedValue).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
            }
        }.frame(maxWidth: .infinity, alignment: .leading)
    }

    private func amount(_ title: String, _ value: Binding<Int>) -> some View {
        HStack(spacing: 4) {
            Text(title)
            TextField(title, text: Binding(get: { String(value.wrappedValue) }, set: { input in
                if input.isEmpty { value.wrappedValue = 0 }
                else if let n = Int(input), (0...99999).contains(n) { value.wrappedValue = n }
            })).frame(width: 57).textFieldStyle(.roundedBorder)
            Text("kr").foregroundStyle(.secondary)
        }
    }

    private func metric(_ title: String, _ key: WritableKeyPath<Visit, Int?>, _ color: Color) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(title).font(.headline)
                Text(note[keyPath: key].map { "\($0) / 10" } ?? "—").foregroundStyle(.secondary)
                Spacer()
                Chart {
                    ForEach(Array(person.visits.prefix(index + 1).enumerated()), id: \.element.id) { i, visit in
                        if let score = visit[keyPath: key] {
                            LineMark(x: .value("Visit", i), y: .value(title, score)).symbol(.circle).symbolSize(22)
                        }
                    }
                }.chartYScale(domain: 0...10).chartXAxis(.hidden).chartYAxis(.hidden)
                    .foregroundStyle(color).frame(width: 107, height: 31).padding(.horizontal, 5)
            }
            HStack(spacing: 3) {
                ForEach(0...10, id: \.self) { n in
                    let active = note[keyPath: key] == n
                    Button {
                        person.visits[index][keyPath: key] = active ? nil : n
                    } label: {
                        Text("\(n)").font(.callout.bold()).frame(maxWidth: .infinity, minHeight: 26)
                            .background(color.opacity(active ? 1 : 0.11), in: .rect(cornerRadius: 5))
                            .foregroundStyle(active ? Color.white : Color.primary).contentShape(.rect)
                    }.buttonStyle(.plain).disabled(note.finalized != nil)
                }
            }
        }.panel()
    }
}
