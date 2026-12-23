import Foundation
import ExpoModulesCore
import QuickLook

/// Only finished, phone-local result files. Do not walk the page or processing trees.
struct ChatScanResults {
  let files: ChatScanConnectionFiles
  let document: String

  func directory() throws -> URL {
    let dir = try files.checked([files.project, document])
    let marker = files.root.appendingPathComponent(".store-id")
    guard (try? FileManager.default.destinationOfSymbolicLink(atPath: marker.path)) == nil,
          try String(contentsOf: marker, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines) == files.library
    else { throw files.failure("Library changed") }
    return dir
  }

  func candidate(_ name: String) -> Bool {
    ChatScanConnectionFiles.segment(name) &&
      !["pages", "originals", "processing", "sync-conflicts", "manifest.json", "index.json", "brief.md", "library-id"].contains(name.lowercased()) &&
      !name.unicodeScalars.contains { (0x202A...0x202E).contains($0.value) || (0x2066...0x2069).contains($0.value) }
  }

  func supported(_ url: URL) -> Bool {
    ["md", "txt", "csv", "json", "jpg", "jpeg", "png", "pdf"].contains(url.pathExtension.lowercased())
  }

  func list() throws -> [String] {
    var paths = [String]()
    func visit(_ url: URL, _ parts: [String]) throws {
      let entries = try FileManager.default.contentsOfDirectory(at: url, includingPropertiesForKeys: [.isDirectoryKey, .isRegularFileKey, .isSymbolicLinkKey], options: .skipsHiddenFiles)
      for child in entries where candidate(child.lastPathComponent) {
        guard let info = try? child.resourceValues(forKeys: [.isDirectoryKey, .isRegularFileKey, .isSymbolicLinkKey]), info.isSymbolicLink == false else { continue }
        let path = parts + [child.lastPathComponent]
        if info.isDirectory == true && path.count < 20 {
          try? visit(child, path)
        } else if info.isRegularFile == true && supported(child) {
          paths.append(path.joined(separator: "/"))
        }
      }
    }
    try visit(directory(), [])
    return paths.sorted { $0.localizedStandardCompare($1) == .orderedAscending }
  }

  func result(_ path: String) throws -> URL {
    _ = try directory()
    let parts = path.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
    guard !parts.isEmpty, parts.count <= 20, parts.allSatisfy(candidate) else { throw files.failure("Invalid result") }
    let url = try files.checked([files.project, document] + parts)
    let attrs = try FileManager.default.attributesOfItem(atPath: url.path)
    guard supported(url), attrs[.type] as? FileAttributeType == .typeRegular else { throw files.failure("Result unavailable") }
    return url
  }
}

private final class ResultPreview: NSObject, QLPreviewControllerDataSource {
  let file: NSURL
  init(_ file: NSURL) { self.file = file }
  func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }
  func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem { file }
}

public final class ChatScanResultsModule: Module {
  private var preview: ResultPreview?
  private func results(_ project: String, _ document: String, _ library: String) throws -> ChatScanResults {
    let root = try FileManager.default.url(for: .documentDirectory, in: .userDomainMask, appropriateFor: nil, create: false).appendingPathComponent("ChatScan", isDirectory: true)
    return try ChatScanResults(files: ChatScanConnectionFiles(root: root, project: project, library: library), document: document)
  }

  public func definition() -> ModuleDefinition {
    Name("ChatScanResults")
    AsyncFunction("list") { (project: String, document: String, library: String) -> [String] in
      try self.results(project, document, library).list()
    }
    AsyncFunction("resolve") { (project: String, document: String, library: String, path: String) -> String in
      try self.results(project, document, library).result(path).absoluteString
    }
    AsyncFunction("preview") { (project: String, document: String, library: String, path: String) -> Bool in
      let url = try self.results(project, document, library).result(path) as NSURL
      guard QLPreviewController.canPreview(url), let presenter = self.appContext?.utilities?.currentViewController() else { return false }
      let controller = QLPreviewController()
      self.preview = ResultPreview(url)
      controller.dataSource = self.preview
      presenter.present(controller, animated: true)
      return true
    }.runOnQueue(.main)
  }
}
