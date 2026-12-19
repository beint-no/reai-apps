import SwiftUI
import AppKit
import Combine
import OSLog
import UniformTypeIdentifiers

struct PracticeView: View {
    let back: () -> Void
    @State private var store: PracticeStore?
    @State private var password = ""
    @State private var repeatPassword = ""
    @State private var actor = ""
    @State private var clinic = ""
    @State private var restore: URL?
    @State private var folder: URL?
    @State private var renew = false
    @State private var error = ""
    @State private var selected = ""
    @State private var reason = "Direct care"
    @State private var tab = "Visits"
    @State private var search = ""
    @State private var audit = false
    @State private var registering = false
    @State private var identity = Identity()
    @State private var note = ""
    @State private var detail = ""
    @State private var action = "Access request"
    @State private var target = 0
    @State private var verified = false
    @State private var confirming = ""
    @State private var dirty = false
    @State private var lastInput = Date.now
    @State private var monitor: Any?
    @Environment(\.scenePhase) private var phase
    private var exists: Bool { FileManager.default.fileExists(atPath: PracticeStore.file.path) }
    private var creating: Bool { !exists && restore == nil }
    private let timer = Timer.publish(every: 5, on: .main, in: .common).autoconnect()
    private let purposes = ["Direct care", "Patient rights", "Audit review"]
    private let decisions = ["Access request", "Correction request", "Restriction request", "Deletion request",
                             "Record disclosure", "Refuse with appeal details", "Close request", "Restrict access",
                             "Lift restriction", "Correct identity", "Delete entry under §§ 43–44"]

    var body: some View {
        Group {
            if let store {
                desk(store)
            } else { gate }
        }
        .alert("ReAI Physio", isPresented: Binding(get: { !error.isEmpty }, set: { _ in error = "" })) {
            Button("OK") {}
        } message: { Text(error) }
        .alert(confirming, isPresented: Binding(get: { !confirming.isEmpty }, set: { _ in confirming = "" })) {
            Button("Cancel", role: .cancel) {}
            Button("Confirm", role: .destructive) { apply() }
        } message: {
            if tab == "Visits" { Text("This locks the original. Any correction will be dated and attributed separately.") }
            else if action.hasPrefix("Delete") { Text("Verify the legal grounds first. This removes the note from the current file. Handle older backups and exported copies separately.") }
            else { Text("Verify the patient and grounds. This decision will remain in the history.") }
        }
        .onAppear {
            monitor = NSEvent.addLocalMonitorForEvents(matching: [.keyDown, .leftMouseDown, .scrollWheel]) { event in
                lastInput = .now
                return event
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.willTerminateNotification)) { _ in lock() }
        .onDisappear { lock(); if let monitor { NSEvent.removeMonitor(monitor) } }
        .task(id: note) {
            guard dirty else { return }
            try? await Task.sleep(for: .seconds(2))
            if !Task.isCancelled && dirty { saveNote(sign: false) }
        }
        .onReceive(timer) { _ in
            if let store, Date.now.timeIntervalSince(lastInput) >= 300 || Int(Date.now.timeIntervalSince1970) >= store.value.expires {
                lock()
            }
        }
        .onReceive(NSWorkspace.shared.notificationCenter.publisher(for: NSWorkspace.sessionDidResignActiveNotification)) { _ in lock() }
        .onReceive(NSWorkspace.shared.notificationCenter.publisher(for: NSWorkspace.willSleepNotification)) { _ in lock() }
        .onChange(of: phase) { if phase == .background { lock() } }
    }

    private var gate: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Label("Private practice", systemImage: "lock.shield").font(.largeTitle.bold())
                Text("Single practitioner · Evaluation only. Use invented data until clinical readiness is verified.").foregroundStyle(.secondary)
                if creating {
                    TextField("Therapist · full name and HPR number", text: $actor)
                    TextField("Clinic · name, organisation number and contact details", text: $clinic)
                }
                SecureField("Passphrase · at least 16 characters", text: $password)
                if creating {
                    SecureField("Repeat passphrase", text: $repeatPassword)
                    Text("Store the passphrase separately. Losing it makes the journal and all backups unreadable.").font(.callout)
                }
                if let restore { Text("Restore from \(restore.lastPathComponent)").lineLimit(1) }
                HStack {
                    Button("Backup folder…") { folder = choose(folder: true) }
                    Text(folder?.lastPathComponent ?? (exists ? "Use the saved location" : "Select a separate protected drive"))
                }
                Text("Each change refreshes today's encrypted copy. Keep older days offline. Restore only to an empty workspace and use a fresh backup folder.").foregroundStyle(.secondary)
                Toggle("I am the authorised practitioner. Grant or renew my access for one year if needed.", isOn: $renew)
                HStack {
                    Button(creating ? "Create workspace" : restore != nil ? "Restore & open" : "Unlock") { unlock() }
                        .buttonStyle(.borderedProminent).disabled(!valid)
                    if !exists {
                        Button(restore == nil ? "Restore backup…" : "Cancel restore") {
                            restore = restore == nil ? choose(folder: false) : nil
                        }
                    }
                    Spacer()
                    Button("Return to demo", action: back)
                }
            }.textFieldStyle(.roundedBorder).controlSize(.large).frame(width: 550).padding(32).panel().padding(36)
        }.frame(maxWidth: .infinity).background(Color(nsColor: .windowBackgroundColor))
    }

    private var valid: Bool {
        password.clean.precomposedStringWithCanonicalMapping.unicodeScalars.count >= 16 && (exists || folder != nil) &&
        (!creating || (renew && password == repeatPassword && !actor.clean.isEmpty && !clinic.clean.isEmpty))
    }

    private func choose(folder: Bool) -> URL? {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = folder
        panel.canChooseFiles = !folder
        panel.canCreateDirectories = folder
        if !folder { panel.allowedContentTypes = [UTType(filenameExtension: "rphy") ?? .data] }
        return panel.runModal() == .OK ? panel.url : nil
    }

    private func unlock() {
        defer { password = ""; repeatPassword = ""; renew = false }
        do {
            let fresh = creating ? Practice(actor: actor.clean, clinic: clinic.clean, backup: folder?.path ?? "") : nil
            let disk = try PracticeStore(password: password, create: fresh, restore: restore)
            var data = disk.value
            if let folder { data.backup = folder.path }
            var operation = fresh != nil ? "Created · authorised" : restore != nil ? "Restored backup" : "Unlocked"
            if data.expires <= Int(Date.now.timeIntervalSince1970) {
                guard renew else { error = "Access expired. Review your authority before renewing."; return }
                data.expires = Int(Date.now.timeIntervalSince1970) + 31_536_000
                operation += " · renewed"
            }
            try disk.commit(data, operation, "Practice administration", "Patient directory · names and identifiers")
            store = disk
            actor = ""; clinic = ""; restore = nil; folder = nil
            lastInput = .now
        } catch {
            PracticeStore.access.error("Workspace unlock or recovery failed")
            self.error = "Could not open the workspace. Check the passphrase, file, backup drive and whether another copy is open. Use a fresh backup folder if recovering."
        }
    }

    private func lock() {
        guard let store else { return }
        if dirty { saveNote(sign: false) }
        do { try store.commit(store.value, "Locked", "End of session", "Workspace") }
        catch { self.error = "Could not save before locking. Check your journal and backup drive." }
        self.store = nil
        confirming = ""; search = ""; audit = false; reason = purposes[0]
        clearPatient()
    }

    private func clearPatient() {
        selected = ""; registering = false; identity = Identity()
        tab = "Visits"; note = ""; detail = ""; verified = false
        dirty = false; target = 0; action = decisions[0]
    }

    private func desk(_ disk: PracticeStore) -> some View {
        let data = disk.value
        return HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 14) {
                Label("Physio", systemImage: "figure.run").font(.title.bold()).foregroundStyle(ocean)
                Text(data.actor).font(.headline)
                Text(data.clinic).font(.callout).foregroundStyle(.secondary)
                Picker("Purpose", selection: $reason) { ForEach(purposes, id: \.self) { Text($0) } }
                    .disabled(dirty)
                    .onChange(of: reason) { clearPatient(); audit = false }
                TextField("Name or patient identifier", text: $search).textFieldStyle(.roundedBorder)
                Button("Register patient") { clearPatient(); audit = false; registering = true }
                    .disabled(dirty || reason != purposes[0])
                ScrollView {
                    ForEach(data.people.filter { search.isEmpty || ($0.name + " " + $0.reference).localizedCaseInsensitiveContains(search) }, id: \.id) { p in
                        Button { open(p) } label: {
                            VStack(alignment: .leading, spacing: 5) {
                                Text(p.name).bold()
                                Text(p.reference).foregroundStyle(.secondary)
                                if p.blocked { Text("Restricted").foregroundStyle(.orange) }
                            }.frame(maxWidth: .infinity, alignment: .leading).padding(10)
                                .background(selected == p.id ? ocean.opacity(0.14) : .clear, in: .rect(cornerRadius: 10)).contentShape(.rect)
                        }.buttonStyle(.plain).disabled(dirty)
                    }
                }
                Divider()
                Button("Audit & recovery") {
                    if commit(data, "Reviewed audit", "Internal control", "Full event log") {
                        clearPatient(); audit = true
                    }
                }
                .disabled(dirty)
                Button("Lock now") { lock() }.keyboardShortcut("l", modifiers: .command)
            }.padding(20).frame(width: 269)
            Divider()
            VStack(spacing: 0) {
                HStack {
                    Text("Evaluation · Use fictional details only").bold()
                    Spacer()
                    Label(dirty ? "Unsaved draft" : "Encrypted · 5 min lock", systemImage: "lock")
                }.padding().background(.orange.opacity(0.12))
                ScrollView {
                    VStack(alignment: .leading, spacing: 18) {
                        if audit { auditView(data) }
                        else if registering {
                            Text("Register patient").font(.title.bold())
                            identityFields
                            Button("Create & open record") { register() }.disabled(!identity.ready)
                        } else if let p = data.people.first(where: { $0.id == selected }) {
                            patientView(p, data)
                        } else {
                            Text("Patient directory").font(.largeTitle.bold())
                            Text("Choose your purpose before opening a record. Each access is logged. Use Patient rights to handle requests or review restrictions.")
                        }
                    }.frame(maxWidth: .infinity, alignment: .leading).padding(26)
                }.id(selected + tab)
            }.background(Color(nsColor: .windowBackgroundColor))
        }
    }

    private func open(_ p: Patient) {
        guard let disk = store else { return }
        let allowed = !p.blocked || reason == purposes[1]
        guard commit(disk.value, allowed ? "Opened record" : "Denied restricted record", reason,
                     allowed ? (p.blocked ? "Profile and requests" : "Profile, \(p.entries.count) notes and requests") : "No notes", p.id) else { return }
        guard allowed else { error = "Access restricted. Use Patient rights to review the restriction."; return }
        clearPatient(); audit = false; selected = p.id
        identity = Identity(name: p.name, reference: p.reference, contact: p.contact, alerts: p.alerts)
        if !p.blocked, let last = p.entries.last, last.signed.isEmpty { note = last.text }
        target = 0
        if reason == purposes[1] { tab = "Patient rights" }
    }

    private var identityFields: some View {
        VStack(spacing: 12) {
            TextField("Full name", text: $identity.name)
            TextField("Unique patient identifier · verify identity", text: $identity.reference)
            TextField("Contact details", text: $identity.contact)
            TextField("Critical alerts, GP and other relevant information", text: $identity.alerts, axis: .vertical)
        }.textFieldStyle(.roundedBorder).controlSize(.large).panel()
    }

    private func register() {
        guard var data = store?.value, identity.ready, unique(data) else { return }
        let p = Patient(name: identity.name.clean, reference: identity.reference.clean, contact: identity.contact.clean, alerts: identity.alerts.clean)
        data.people.append(p)
        if commit(data, "Registered and opened", reason, "Profile", p.id) {
            registering = false; selected = p.id; search = ""
        }
    }

    private func unique(_ data: Practice) -> Bool {
        if data.people.contains(where: { $0.id != selected && $0.reference.normalized == identity.reference.normalized }) {
            error = "That identifier already exists."; return false
        }
        return true
    }

    @ViewBuilder private func patientView(_ p: Patient, _ data: Practice) -> some View {
        Text(p.name).font(.largeTitle.bold())
        Text(p.reference + "   ·   " + p.contact)
        if !p.alerts.isEmpty && !p.blocked { Text(p.alerts).font(.headline).foregroundStyle(.primary) }
        if p.blocked { Text("Restricted · review only").bold() }
        Picker("", selection: Binding(get: { tab }, set: { next in
            if commit(data, "Viewed " + next, reason, next, p.id) {
                tab = next; verified = false
            }
        })) {
            ForEach(["Visits", "Patient rights", "Access log"], id: \.self) { Text($0) }
        }.pickerStyle(.segmented).disabled(dirty)
        if tab == "Visits" && p.blocked { Text("Access is restricted. Review the decision under Patient rights.") }
        else if tab == "Visits" {
            if !p.blocked && reason == purposes[0] {
                VStack(alignment: .leading, spacing: 12) {
                    HStack {
                        Text("Consultation").font(.title2.bold())
                        Spacer()
                        Button("Insert template") { note = template; dirty = true }.disabled(!note.isEmpty)
                    }
                    TextEditor(text: Binding(get: { note }, set: { note = $0; dirty = true }))
                        .font(.body).frame(minHeight: 175).padding(6)
                        .overlay(RoundedRectangle(cornerRadius: 6).stroke(.secondary.opacity(0.4)))
                        .autocorrectionDisabled()
                    HStack {
                        Button("Save draft") { saveNote(sign: false) }.disabled(!dirty)
                        Button("Sign note") { confirming = "Sign as \(data.actor) for \(p.name)?" }
                            .buttonStyle(.borderedProminent).disabled(note.clean.isEmpty || note.clean == template.clean)
                        Spacer()
                        Text("Include date, place and type of contact.").foregroundStyle(.secondary)
                    }
                }.panel()
            }
            ForEach(p.entries.reversed().filter { !$0.signed.isEmpty }, id: \.number) { item in
                VStack(alignment: .leading, spacing: 10) {
                    Text("Note \(item.number) · \(item.signed) · \(data.actor)").bold()
                    Text(item.removed ? "Deleted by recorded decision" : item.text)
                    ForEach(item.corrections, id: \.self) { Text($0).foregroundStyle(ocean) }
                }.frame(maxWidth: .infinity, alignment: .leading).panel()
            }
        } else if tab == "Access log" {
            if reason == purposes[1] { copyButtons(p, log: true) }
            eventList(data.history(p))
        } else {
            if reason == purposes[1] {
                copyButtons(p, log: false)
                Picker("Request or decision", selection: $action) {
                    ForEach(decisions + ["Append signed correction"], id: \.self) { Text($0) }
                }.onChange(of: action) { verified = false }
                if action == "Correct identity" { identityFields }
                if entryAction {
                    Picker("Note", selection: $target) {
                        ForEach(p.entries.filter { !$0.removed }, id: \.number) { e in
                            Text("Note \(e.number) · \(e.signed.isEmpty ? "Draft" : e.signed)").tag(e.number)
                        }
                        Text("Choose a note").tag(0)
                    }
                }
                TextField("Request, grounds, recipient, period and outcome. For refusal include appeal guidance.", text: $detail, axis: .vertical)
                    .lineLimit(3...10).textFieldStyle(.roundedBorder)
                Button("Record decision") { confirming = "\(action) · \(p.name)?" }.disabled(!verified || detail.clean.isEmpty || (p.blocked && entryAction))
            } else { Text("Choose Patient rights as your purpose and reopen this record to handle requests.") }
            ForEach(p.requests.reversed(), id: \.self) { Text($0).panel() }
        }
    }

    private var entryAction: Bool { action.hasPrefix("Delete entry") || action.hasPrefix("Append") }

    @ViewBuilder private func copyButtons(_ p: Patient, log: Bool) -> some View {
        Toggle("I verified identity, authority and the information to disclose.", isOn: $verified)
        Button(log ? "Save access log…" : "Save signed notes…") {
            let dialog = NSSavePanel()
            dialog.allowedContentTypes = [.plainText]
            dialog.nameFieldStringValue = log ? "Access.txt" : "Journal.txt"
            dialog.message = "Unencrypted copy for this patient only. Save to a protected destination. Record the actual disclosure separately."
            guard dialog.runModal() == .OK, let url = dialog.url, let data = store?.value,
                  selected == p.id, verified, !p.blocked,
                  commit(data, "Authorised plain-text export", reason, log ? "Access log" : "Signed notes and profile", p.id)
            else { return }
            do {
                guard url.pathExtension.lowercased() == "txt" else { throw CocoaError(.fileWriteNoPermission) }
                try data.copy(p, log: log).write(to: url, atomically: true, encoding: .utf8)
                try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
                commit(store?.value ?? data, "Saved patient copy", reason, log ? "Access log" : "Profile and signed notes", p.id)
            }
            catch { self.error = "Could not write the copy." }
            verified = false
        }.disabled(!verified || p.blocked)
    }

    private func saveNote(sign: Bool) {
        guard var data = store?.value, let i = data.people.firstIndex(where: { $0.id == selected }),
              !data.people[i].blocked, reason == purposes[0] else { return }
        var entries = data.people[i].entries
        if entries.last?.signed.isEmpty == true { entries.removeLast() }
        entries.append(Entry(number: entries.count + 1, text: note, signed: sign ? stamp() : ""))
        data.people[i].entries = entries
        if commit(data, sign ? "Signed" : "Saved draft", reason, "Note \(entries.count)", selected) {
            dirty = false
            if sign { note = "" }
        }
    }

    private func apply() {
        if tab == "Visits" { saveNote(sign: true); return }
        guard var data = store?.value, reason == purposes[1], verified, !detail.clean.isEmpty,
              let i = data.people.firstIndex(where: { $0.id == selected }) else { return }
        var p = data.people[i]
        let info = "\(stamp()) · \(data.actor) · \(action)\n\(detail.clean)"
        if entryAction {
            guard let j = p.entries.firstIndex(where: { $0.number == target && !$0.removed }) else { error = "Select a note."; return }
            guard !p.blocked else { error = "Review the restriction first."; return }
            if action.hasPrefix("Delete") {
                p.entries[j] = Entry(number: target, text: "", signed: stamp(), removed: true)
            } else {
                guard !p.entries[j].signed.isEmpty else { error = "Edit an unsigned draft under Direct care."; return }
                p.entries[j].corrections.append(info)
            }
        }
        if action == "Restrict access" { p.blocked = true }
        if action == "Lift restriction" { p.blocked = false }
        if action == "Correct identity" {
            guard identity.ready, unique(data) else { error = "Check identity, uniqueness and contact details."; return }
            p.requests.append("\(stamp()) · Previous details · \(p.name) · \(p.reference) · \(p.contact) · \(p.alerts)")
            p.name = identity.name.clean; p.reference = identity.reference.clean
            p.contact = identity.contact.clean; p.alerts = identity.alerts.clean
        }
        p.requests.append(action.hasPrefix("Append") ? "\(stamp()) · Correction to note \(target)" : info + (entryAction ? " · Note \(target)" : ""))
        data.people[i] = p
        if commit(data, action, reason, entryAction ? "Note \(target)" : "Patient rights", selected) {
            detail = ""; verified = false; target = 0; action = decisions[0]
        }
    }

    @ViewBuilder private func auditView(_ data: Practice) -> some View {
        Text("Audit & recovery").font(.largeTitle.bold())
        Text("Daily encrypted copy · " + data.backup)
        Text("Authority through " + Date(timeIntervalSince1970: Double(data.expires)).formatted())
        Button("Verify backup…") {
            guard let file = choose(folder: false), let disk = store else { return }
            do {
                let recovered = try disk.archive.open(Data(contentsOf: file))
                guard recovered.id == data.id else { throw CocoaError(.fileReadCorruptFile) }
                if commit(data, "Verified backup", "Recovery check", "Encrypted archive") {
                    error = "Verified \(recovered.people.count) records and \(recovered.events.count) events. Last event \(recovered.events.last?.at ?? "unknown"). No records replaced."
                }
            } catch { self.error = "Invalid backup or different workspace." }
        }
        eventList(data.events)
    }

    private func eventList(_ events: [Audit]) -> some View {
        LazyVStack(alignment: .leading, spacing: 9) {
            ForEach(events.indices.reversed(), id: \.self) { i in
                let event = events[i]
                Text(event.line + (store?.value.people.first(where: { $0.id == event.patient }).map { "\n" + $0.name + " · " + $0.reference } ?? ""))
                    .frame(maxWidth: .infinity, alignment: .leading).panel()
            }
        }
    }

    @discardableResult private func commit(_ data: Practice, _ operation: String, _ purpose: String, _ scope: String, _ patient: String = "*") -> Bool {
        guard let store else { return false }
        do {
            try store.commit(data, operation, purpose, scope, patient: patient)
            return true
        } catch {
            self.error = "Action blocked. Check the backup drive, disk space and access period. If the primary drive failed, verify the newest backup before recovery."
            return false
        }
    }
}

private struct Identity {
    var name = ""
    var reference = ""
    var contact = ""
    var alerts = ""
    var ready: Bool { !name.clean.isEmpty && !reference.normalized.isEmpty && !contact.clean.isEmpty }
}

private extension String {
    var clean: String { trimmingCharacters(in: .whitespacesAndNewlines) }
    var normalized: String { lowercased().filter { $0.isLetter || $0.isNumber } }
}

private let template = """
Dato, sted og kontaktform:
Anamnese, mål og funksjon:
Smerte og undersøkelse:
Vurdering:
Tiltak, informasjon og samtykke:
Hjemmeøvelser og videre plan:
"""
