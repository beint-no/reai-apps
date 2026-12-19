import CryptoKit
import Foundation
import Security

struct Store {
    private let file = URL.applicationSupportDirectory.appending(path: "no.reai.physio/demo-v1.dat")
    private let key: SymmetricKey

    init() throws {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrAccount as String: "offline-demo",
            kSecAttrService as String: "no.reai.physio",
            kSecReturnData as String: true
        ]
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecSuccess, let bytes = result as? Data, bytes.count == 32 {
            key = SymmetricKey(data: bytes)
        } else if status == errSecItemNotFound && !FileManager.default.fileExists(atPath: file.path) {
            let newKey = SymmetricKey(size: .bits256)
            query.removeValue(forKey: kSecReturnData as String)
            query[kSecValueData as String] = newKey.withUnsafeBytes { Data($0) }
            query[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            guard SecItemAdd(query as CFDictionary, nil) == errSecSuccess else { throw CocoaError(.fileWriteNoPermission) }
            key = newKey
        } else {
            throw CocoaError(.fileReadNoPermission)
        }
    }

    func load() throws -> Journal {
        guard FileManager.default.fileExists(atPath: file.path) else { return .examples() }
        let box = try AES.GCM.SealedBox(combined: Data(contentsOf: file))
        return try JSONDecoder().decode(Journal.self, from: AES.GCM.open(box, using: key))
    }

    func save(_ data: Journal) throws {
        let box = try AES.GCM.seal(JSONEncoder().encode(data), using: key)
        guard let bytes = box.combined else { throw CocoaError(.fileWriteUnknown) }
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try bytes.write(to: file, options: .atomic)
    }
}
