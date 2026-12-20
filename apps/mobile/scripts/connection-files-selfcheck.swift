// Compile with ChatScanConnectionFiles.swift and ChatScanConnectionClient.swift; synthetic data only.
import Foundation

@main struct ConnectionSelfCheck {
  static func main() throws {
    let manager = FileManager.default
    let root = manager.temporaryDirectory.appendingPathComponent("chatscan-connection-check-" + UUID().uuidString)
    try manager.createDirectory(at: root.appendingPathComponent("project-a/document-1/pages"), withIntermediateDirectories: true)
    defer { try? manager.removeItem(at: root) }
    func write(_ path: String, _ data: Data) throws { try data.write(to: root.appendingPathComponent(path)) }
    func json(_ path: String, _ value: Any) throws { try write(path, JSONSerialization.data(withJSONObject: value)) }
    func require(_ value: @autoclosure () -> Bool, _ message: String) { precondition(value(), message) }
    var rejected = 0
    func refuses(_ code: String? = nil, _ block: () throws -> Void) {
      do { try block(); fatalError("Expected rejection") } catch {
        if let code { require(ChatScanConnectionFiles.errorCode(error) == code, "Stable file error code") }
        rejected += 1
      }
    }
    try write(".store-id", Data("synthetic-library".utf8))
    try json("index.json", ["projects": [["id": "project-a", "name": "Allowed", "documents": ["document-1"]], ["id": "private-project", "documents": ["private-document"]]], "names": ["document-1": "One", "private-document": "Secret"], "numbers": ["document-1": 1, "private-document": 2]])
    try json("project-a/document-1/manifest.json", ["examId": "document-1", "captureSessionId": "capture-1", "pages": [["index": 0, "blobHash": "synthetic"]]])
    try write("project-a/document-1/pages/synthetic.jpg", Data([1, 2, 3]))
    let files = try ChatScanConnectionFiles(root: root, project: "project-a", library: "synthetic-library")
    let inventory = try files.execute(["operation": "inventory"])
    let index = inventory["index"] as! [String: Any]
    require((index["projects"] as! [[String: Any]]).count == 1, "Project scope")
    require((index["names"] as! [String: String])["private-document"] == nil, "No unrelated names")
    require((index["names"] as! [String: String])["document-1"] == "One", "Document label retained")
    require((index["numbers"] as! [String: Int])["document-1"] == 1, "Document number retained")
    require((inventory["documents"] as! [[String: Any]]).count == 1, "Manifest inventory")
    func command(_ operation: String, _ path: String) -> [String: Any] { ["operation": operation, "project": "project-a", "document": "document-1", "path": path] }
    let source = try files.execute(command("read", "pages/synthetic.jpg"))
    require(source["base64"] as? String == Data([1, 2, 3]).base64EncodedString(), "Read original bytes")
    var save = command("write", "transcript.md"); save["base64"] = Data("# One document\n".utf8).base64EncodedString()
    let created = try files.execute(save)
    refuses("file-conflict") { _ = try files.execute(save) }
    save["expectedSha256"] = created["sha256"]; save["base64"] = Data("# Updated\n".utf8).base64EncodedString()
    let updated = try files.execute(save)
    require(updated["sha256"] as? String == ChatScanConnectionFiles.hash(Data("# Updated\n".utf8)), "CAS update")
    refuses("file-conflict") { _ = try files.execute(save) }
    refuses("not-found") { _ = try files.execute(command("read", "missing.md")) }
    for path in ["../index.json", "/manifest.json", ".hidden.md", "pages/new.jpg", "originals/new.jpg", "sync-conflicts/new.json", "manifest.json", "nested/index.json", "nested/pages/new.jpg", "nested/manifest.json/result.md", " padded.md", "a%2fb.md", "new.swift"] {
      var invalid = command("write", path); invalid["base64"] = Data("blocked".utf8).base64EncodedString()
      refuses { _ = try files.execute(invalid) }
    }
    var outside = command("read", "pages/synthetic.jpg"); outside["project"] = "private-project"
    refuses { _ = try files.execute(outside) }
    outside = command("read", "pages/synthetic.jpg"); outside["document"] = "unindexed"
    refuses { _ = try files.execute(outside) }
    try manager.createSymbolicLink(at: root.appendingPathComponent("project-a/document-1/linked"), withDestinationURL: root)
    refuses { _ = try files.execute(command("read", "linked/index.json")) }
    var linkSave = command("write", "linked/result.md"); linkSave["base64"] = Data("blocked".utf8).base64EncodedString()
    refuses { _ = try files.execute(linkSave) }
    let base = "chatscan://pair?endpoint=https%3A%2F%2F192.168.1.2%3A4321&fingerprint=" + String(repeating: "a", count: 64) + "&token=" + String(repeating: "b", count: 43)
    let pairing = try ChatScanPairing(base)
    require(pairing.endpoint.host == "192.168.1.2", "Local pairing")
    for address in ["100.64.0.0", "100.100.10.20", "100.127.255.255"] {
      let shared = try ChatScanPairing(base.replacingOccurrences(of: "192.168.1.2", with: address))
      require(shared.endpoint.host == address, "Shared-address Wi-Fi pairing")
    }
    for address in ["100.63.255.255", "100.128.0.0"] {
      refuses { _ = try ChatScanPairing(base.replacingOccurrences(of: "192.168.1.2", with: address)) }
    }
    for invalid in [base.replacingOccurrences(of: "192.168.1.2", with: "8.8.8.8"), base.replacingOccurrences(of: "https%3A", with: "http%3A"), base + "&token=extra", base + "#fragment", base.replacingOccurrences(of: String(repeating: "a", count: 64), with: "short")] {
      refuses { _ = try ChatScanPairing(invalid) }
    }
    print("PASS: scoped inventory, source read, create/CAS update, and \(rejected) refused file/pairing requests")
  }
}
