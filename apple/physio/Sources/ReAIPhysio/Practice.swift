import Foundation
import CryptoKit
import CommonCrypto
import OSLog
import Observation

func stamp() -> String { Date.now.ISO8601Format() }

struct Patient: Codable {
    var id = UUID().uuidString
    var name: String
    var reference: String
    var contact: String
    var alerts: String
    var blocked = false
    var entries: [Entry] = []
    var requests: [String] = []
}

struct Entry: Codable {
    var number: Int
    var text: String
    var signed: String
    var corrections: [String] = []
    var removed = false
}

struct Audit: Codable {
    var at = stamp()
    var session: String
    var patient: String
    var action: String
    var basis: String
    var scope: String
    var actor: String
    var clinic: String

    var line: String { "\(at)   \(actor) · \(clinic)\n\(action)  ·  \(basis)  ·  \(scope)" }
}

struct Practice: Codable {
    var id = UUID().uuidString
    var actor: String
    var clinic: String
    var people: [Patient] = []
    var events: [Audit] = []
    var expires = Int(Date.now.timeIntervalSince1970) + 31_536_000
    var backup: String

    func history(_ person: Patient) -> [Audit] {
        events.drop(while: { $0.patient != person.id }).filter { $0.patient == person.id || $0.patient == "*" }
    }

    func copy(_ person: Patient, log: Bool) -> String {
        var lines = [clinic, actor, person.name, person.reference, stamp()]
        if log {
            lines.append("Tilgangslogg · UTC")
            lines += history(person).map(\.line)
        } else {
            lines += [person.contact, person.alerts, "Journal · UTC"]
            for entry in person.entries where !entry.removed && !entry.signed.isEmpty {
                lines += ["Notat \(entry.number) · \(entry.signed) · \(actor)", entry.text] + entry.corrections
            }
        }
        return lines.joined(separator: "\n\n")
    }
}

// The same envelope is readable on both platforms. Only an authenticated file is decoded.
// Header, random salt, GCM nonce, ciphertext, tag. Dates inside the file use UTC.
struct Archive {
    static let magic = Data("RPHY01".utf8)
    private let key: SymmetricKey
    private let header: Data
    init(_ password: String, existing: Data? = nil) throws {
        guard password.precomposedStringWithCanonicalMapping.unicodeScalars.count >= 16 else { throw CocoaError(.fileReadNoPermission) }
        if let existing {
            guard existing.count >= 50, existing.starts(with: Self.magic) else { throw CocoaError(.fileReadCorruptFile) }
            header = Data(existing.prefix(22))
        } else {
            header = Self.magic + SymmetricKey(size: .bits128).withUnsafeBytes { Data($0) }
        }
        let salt = Array(header.suffix(16))
        var bytes = [UInt8](repeating: 0, count: 32)
        defer { bytes.withUnsafeMutableBytes { _ = memset_s($0.baseAddress, $0.count, 0, $0.count) } }
        let pass = password.precomposedStringWithCanonicalMapping
        let result = CCKeyDerivationPBKDF(CCPBKDFAlgorithm(kCCPBKDF2), pass, pass.utf8.count, salt,
                                           salt.count, CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256), 600_000, &bytes, 32)
        guard result == kCCSuccess else { throw CocoaError(.fileWriteUnknown) }
        key = SymmetricKey(data: bytes)
    }

    func seal(_ data: Practice) throws -> Data {
        let encrypted = try AES.GCM.seal(JSONEncoder().encode(data), using: key, authenticating: header)
        guard let bytes = encrypted.combined else { throw CocoaError(.fileWriteUnknown) }
        return header + bytes
    }

    func open(_ bytes: Data) throws -> Practice {
        guard bytes.starts(with: header) else { throw CocoaError(.fileReadCorruptFile) }
        let box = try AES.GCM.SealedBox(combined: bytes.dropFirst(header.count))
        let value = try JSONDecoder().decode(Practice.self, from: AES.GCM.open(box, using: key, authenticating: header))
        guard !value.actor.isEmpty, !value.clinic.isEmpty, UUID(uuidString: value.id) != nil,
              Set(value.people.map(\.id)).count == value.people.count,
              value.people.allSatisfy({ UUID(uuidString: $0.id) != nil }) else { throw CocoaError(.fileReadCorruptFile) }
        return value
    }
}

@Observable final class PracticeStore {
    static var file: URL { URL.applicationSupportDirectory.appending(path: "no.reai.physio/private-v1.rphy") }
    let location: URL
    let archive: Archive
    let session = UUID().uuidString
    private(set) var value: Practice
    private var previous: Data?
    private let lease: FileHandle
    static let access = Logger(subsystem: "no.reai.physio", category: "access")

    private func replace(_ file: URL, with bytes: Data) throws {
        let temporary = file.deletingLastPathComponent().appending(path: UUID().uuidString + ".tmp")
        let fd = Darwin.open(temporary.path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
        guard fd >= 0 else { throw CocoaError(.fileWriteNoPermission) }
        defer { try? FileManager.default.removeItem(at: temporary) }
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        try handle.write(contentsOf: bytes)
        try handle.synchronize()
        try handle.close()
        guard rename(temporary.path, file.path) == 0 else { throw CocoaError(.fileWriteUnknown) }
    }

    init(password: String, create: Practice? = nil, restore: URL? = nil, location: URL = PracticeStore.file) throws {
        self.location = location
        let fm = FileManager.default
        try fm.createDirectory(at: location.deletingLastPathComponent(), withIntermediateDirectories: true)
        let lock = location.appendingPathExtension("lock")
        let fd = Darwin.open(lock.path, O_RDWR | O_CREAT | O_NOFOLLOW, 0o600)
        guard fd >= 0 else { throw CocoaError(.fileWriteNoPermission) }
        lease = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        guard flock(fd, LOCK_EX | LOCK_NB) == 0 else { throw CocoaError(.fileWriteFileExists) }
        if create != nil || restore != nil {
            guard !fm.fileExists(atPath: location.path) else { throw CocoaError(.fileWriteFileExists) }
        }
        if let create {
            archive = try Archive(password)
            value = create
        } else {
            let bytes = try Data(contentsOf: restore ?? location)
            archive = try Archive(password, existing: bytes)
            value = try archive.open(bytes)
            if restore == nil { previous = Data(SHA256.hash(data: bytes)) }
        }
    }

    func commit(_ next: Practice, _ action: String, _ basis: String, _ scope: String, patient: String = "*") throws {
        var data = next
        guard data.expires > Int(Date.now.timeIntervalSince1970) else { throw CocoaError(.fileReadNoPermission) }
        data.events.append(Audit(session: session, patient: patient, action: action, basis: basis,
                                 scope: scope, actor: data.actor, clinic: data.clinic))
        if let previous {
            guard Data(SHA256.hash(data: try Data(contentsOf: location))) == previous else { throw CocoaError(.fileReadCorruptFile) }
        } else if FileManager.default.fileExists(atPath: location.path) { throw CocoaError(.fileWriteFileExists) }
        let bytes = try archive.seal(data)
        let folder = URL(filePath: data.backup, directoryHint: .isDirectory)
        guard folder.resolvingSymlinksInPath().standardizedFileURL.path != location.deletingLastPathComponent().resolvingSymlinksInPath().standardizedFileURL.path
        else { throw CocoaError(.fileWriteNoPermission) }
        let dest = folder.appending(path: "Physio-\(data.id)-\(stamp().prefix(10)).rphy")
        if FileManager.default.fileExists(atPath: dest.path) {
            let existing = try Data(contentsOf: dest)
            guard let previous, Data(SHA256.hash(data: existing)) == previous
            else { throw CocoaError(.fileWriteFileExists) }
        }
        try replace(dest, with: bytes)
        guard try Data(contentsOf: dest) == bytes else { throw CocoaError(.fileWriteUnknown) }
        try replace(location, with: bytes)
        previous = Data(SHA256.hash(data: bytes))
        value = data
        Self.access.notice("Encrypted workspace saved · event \(data.events.count, privacy: .public)")
    }
}
