import Foundation
import CryptoKit

/// All requests are confined to one explicitly approved project and indexed documents.
final class ChatScanConnectionFiles {
  let root: URL
  let project: String
  let library: String
  init(root: URL, project: String, library: String) throws {
    self.root = root; self.project = project; self.library = library
    guard Self.segment(project) else { throw failure("Invalid project") }
  }
  static func segment(_ value: String) -> Bool {
    !value.isEmpty && !value.hasPrefix(".") && value.trimmingCharacters(in: .whitespacesAndNewlines) == value && !value.contains("/") && !value.contains("\\") && !value.contains(":") && !value.contains("%") && !value.unicodeScalars.contains(where: { $0.value < 32 || $0.value == 127 }) && value.utf8.count <= 255
  }
  static func hash(_ data: Data) -> String { SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined() }
  func failure(_ message: String, code: String = "bad-path") -> NSError { NSError(domain: "ChatScanConnection", code: 1, userInfo: [NSLocalizedDescriptionKey: message, "protocolCode": code]) }
  static func errorCode(_ error: Error) -> String {
    let native = error as NSError
    if let code = native.userInfo["protocolCode"] as? String { return code }
    if native.domain == NSCocoaErrorDomain {
      if [CocoaError.Code.fileNoSuchFile.rawValue, CocoaError.Code.fileReadNoSuchFile.rawValue].contains(native.code) { return "not-found" }
      if native.code == CocoaError.Code.fileWriteFileExists.rawValue { return "file-conflict" }
    }
    return "internal-error"
  }
  func checked(_ segments: [String]) throws -> URL {
    var url = root
    // Reject links at the root as well as at every child, including dangling links.
    for part in [""] + segments {
      if !part.isEmpty { guard Self.segment(part) else { throw failure("Invalid file path") }; url.appendPathComponent(part) }
      if (try? FileManager.default.destinationOfSymbolicLink(atPath: url.path)) != nil { throw failure("Symbolic links are not shared") }
    }
    return url
  }
  func readJSON(_ url: URL) throws -> [String: Any] {
    let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
    guard attributes[.type] as? FileAttributeType == .typeRegular, (attributes[.size] as? NSNumber)?.intValue ?? Int.max <= 2 * 1024 * 1024 else { throw failure("Metadata unavailable or too large") }
    guard let value = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any] else { throw failure("Invalid metadata") }
    return value
  }
  func index() throws -> ([String: Any], [String]) {
    let marker = try checked([".store-id"], allowMarker: true)
    guard try String(contentsOf: marker, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines) == library else { throw failure("Library identity changed") }
    let index = try readJSON(checked(["index.json"]))
    guard let projects = index["projects"] as? [[String: Any]], let selected = projects.first(where: { $0["id"] as? String == project }), let documents = selected["documents"] as? [String], documents.count <= 5000, documents.allSatisfy(Self.segment) else { throw failure("Finish a document in the selected project first") }
    var filtered = index; filtered["projects"] = [selected]
    for field in ["names", "numbers"] {
      if let values = index[field] as? [String: Any] { filtered[field] = values.filter { entry in entry.key == project || documents.contains(entry.key) } }
    }
    return (filtered, documents)
  }
  private func checked(_ segments: [String], allowMarker: Bool) throws -> URL {
    guard allowMarker && segments == [".store-id"] else { throw failure("Invalid marker") }
    let target = root.appendingPathComponent(".store-id")
    guard (try? FileManager.default.destinationOfSymbolicLink(atPath: root.path)) == nil, (try? FileManager.default.destinationOfSymbolicLink(atPath: target.path)) == nil else { throw failure("Symbolic links are not shared") }
    return target
  }
  func execute(_ command: [String: Any]) throws -> [String: Any] {
    let (index, documents) = try self.index()
    if command["operation"] as? String == "inventory" {
      var metadataBytes = try JSONSerialization.data(withJSONObject: index).count
      let entries = try documents.map { document -> [String: Any] in
        let manifest = try readJSON(checked([project, document, "manifest.json"]))
        metadataBytes += try JSONSerialization.data(withJSONObject: manifest).count
        guard metadataBytes <= 2 * 1024 * 1024 else { throw failure("Project metadata too large") }
        let brief = try checked([project, document, "brief.md"])
        return ["project": project, "document": document, "manifest": manifest, "hasBrief": FileManager.default.fileExists(atPath: brief.path)]
      }
      return ["index": index, "documents": entries]
    }
    guard command["project"] as? String == project, let document = command["document"] as? String, documents.contains(document), let relative = command["path"] as? String, relative.utf8.count <= 1024 else { throw failure("Document is outside the approved project") }
    _ = try readJSON(checked([project, document, "manifest.json"]))
    let parts = relative.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
    guard !parts.isEmpty, parts.count <= 20, parts.allSatisfy(Self.segment) else { throw failure("Invalid relative path") }
    let target = try checked([project, document] + parts)
    let manager = FileManager.default
    if command["operation"] as? String == "read" {
      let attributes = try manager.attributesOfItem(atPath: target.path)
      guard attributes[.type] as? FileAttributeType == .typeRegular else { throw failure("Only regular files may be read") }
      guard (attributes[.size] as? NSNumber)?.intValue ?? Int.max <= 24 * 1024 * 1024 else { throw failure("File too large", code: "file-too-large") }
      let data = try Data(contentsOf: target)
      guard data.count <= 24 * 1024 * 1024 else { throw failure("File too large", code: "file-too-large") }
      let mime = ["jpg":"image/jpeg", "jpeg":"image/jpeg", "png":"image/png", "heic":"image/heic", "webp":"image/webp", "tiff":"image/tiff", "pdf":"application/pdf", "json":"application/json", "md":"text/markdown", "txt":"text/plain", "csv":"text/csv"][target.pathExtension.lowercased()] ?? "application/octet-stream"
      return ["base64": data.base64EncodedString(), "sha256": Self.hash(data), "mimeType": mime]
    }
    guard command["operation"] as? String == "write", !parts.contains(where: { ["pages", "originals", "sync-conflicts", "manifest.json", "index.json", "library-id"].contains($0.lowercased()) }), ["md", "txt", "csv", "json", "png", "jpg", "jpeg", "pdf"].contains(target.pathExtension.lowercased()), let encoded = command["base64"] as? String, encoded.utf8.count <= 12 * 1024 * 1024, let data = Data(base64Encoded: encoded), data.count <= 8 * 1024 * 1024 else { throw failure("Only result files may be saved") }
    let expected = command["expectedSha256"] as? String
    if let raw = command["expectedSha256"], !(raw is NSNull) {
      guard let expected, expected.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil else { throw failure("Expected hash must be a lowercase SHA256") }
    }
    let exists = manager.fileExists(atPath: target.path)
    func verifyExisting() throws {
      do {
        let attributes = try manager.attributesOfItem(atPath: target.path)
        guard attributes[.type] as? FileAttributeType == .typeRegular, (attributes[.size] as? NSNumber)?.intValue ?? Int.max <= 8 * 1024 * 1024, let expected, Self.hash(try Data(contentsOf: target)) == expected else { throw failure("File changed; read it before replacing it", code: "file-conflict") }
      } catch { throw failure("File changed; read it before replacing it", code: "file-conflict") }
    }
    if exists { try verifyExisting() } else if expected != nil { throw failure("File changed; expected file is missing", code: "file-conflict") }
    try manager.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
    let temporary = target.deletingLastPathComponent().appendingPathComponent(".chatscan-save-" + UUID().uuidString + ".tmp")
    defer { try? manager.removeItem(at: temporary) }
    try data.write(to: temporary, options: .withoutOverwriting)
    _ = try checked([project, document] + parts)
    if exists {
      // Recheck immediately before atomic replacement. Other file editors must also
      // coordinate: a filesystem offers no atomic cross-process compare-hash-and-replace.
      try verifyExisting()
      _ = try manager.replaceItemAt(target, withItemAt: temporary, options: .usingNewMetadataOnly)
    } else {
      // Atomic create-only commit: never replace a file that appeared after the check.
      try manager.linkItem(at: temporary, to: target)
    }
    return ["path": relative, "sha256": Self.hash(data), "bytes": data.count]
  }
}
