import Foundation

enum ChatScanICloudExport {
  private struct Index: Decodable {
    struct Project: Decodable {
      let id: String
      let documents: [String]
    }
    let projects: [Project]
  }

  private struct Manifest: Decodable {
    struct Page: Decodable {
      let blobHash: String
    }
    let pages: [Page]
  }

  private enum ExportError: LocalizedError {
    case invalidPath
    case otherLibrary

    var errorDescription: String? {
      switch self {
      case .invalidPath: return "The scan contains an invalid folder or page name."
      case .otherLibrary: return "This iCloud Drive folder belongs to another ChatScan library."
      }
    }
  }

  // Export owned files only. A reopened scan keeps its last finished copy
  // until it is finished again; Markdown created on the Mac stays beside it.
  static func publish(source: URL, target: URL, storeID: String) throws -> Int {
    let manager = FileManager.default
    let sourceIndex = source.appendingPathComponent("index.json")
    let indexBytes = manager.fileExists(atPath: sourceIndex.path)
      ? try Data(contentsOf: sourceIndex)
      : Data(#"{"syncFormatVersion":1,"generatedBy":"chatscan-ios","projects":[],"names":{}}"#.utf8)
    let index = try JSONDecoder().decode(Index.self, from: indexBytes)

    var coordinationError: NSError?
    var result: Result<Int, Error>?
    let coordinator = NSFileCoordinator(filePresenter: nil)
    let parent = target.deletingLastPathComponent()
    try manager.createDirectory(at: parent, withIntermediateDirectories: true)
    // Coordinate the existing parent: the ChatScan directory may not exist yet.
    coordinator.coordinate(writingItemAt: parent, options: [],
                           error: &coordinationError) { parent in
      result = Result {
        let root = parent.appendingPathComponent(target.lastPathComponent, isDirectory: true)
        try createDirectory(root)
        let marker = root.appendingPathComponent("library-id")
        let claim = Data(storeID.utf8)
        try rejectSymlink(marker)
        if manager.fileExists(atPath: marker.path) {
          let owner = try String(contentsOf: marker, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines)
          guard owner == storeID else { throw ExportError.otherLibrary }
        } else {
          guard try manager.contentsOfDirectory(atPath: root.path).isEmpty else { throw ExportError.otherLibrary }
          try claim.write(to: marker, options: .withoutOverwriting)
        }

        var count = 0
        for project in index.projects {
          guard validSegment(project.id) else { throw ExportError.invalidPath }
          for id in project.documents {
            guard validSegment(id) else { throw ExportError.invalidPath }
            let relativePath = "\(project.id)/\(id)"
            let from = source.appendingPathComponent(relativePath, isDirectory: true)
            let projectFolder = root.appendingPathComponent(project.id, isDirectory: true)
            try createDirectory(projectFolder)
            let to = projectFolder.appendingPathComponent(id, isDirectory: true)
            try createDirectory(to)
            let manifestBytes = try Data(contentsOf: from.appendingPathComponent("manifest.json"))
            let manifest = try JSONDecoder().decode(Manifest.self, from: manifestBytes)
            let pages = to.appendingPathComponent("pages", isDirectory: true)
            try createDirectory(pages)
            for page in manifest.pages {
              guard page.blobHash.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil else {
                throw ExportError.invalidPath
              }
              let name = "\(page.blobHash).jpg"
              let destination = pages.appendingPathComponent(name)
              try rejectSymlink(destination)
              if !manager.fileExists(atPath: destination.path) {
                let bytes = try Data(contentsOf: from.appendingPathComponent("pages/\(name)"))
                try bytes.write(to: destination, options: .atomic)
              }
            }
            try writeIfChanged(manifestBytes, to: to.appendingPathComponent("manifest.json"))
            count += 1
          }
        }
        try writeIfChanged(indexBytes, to: root.appendingPathComponent("index.json"))
        return count
      }
    }
    if let coordinationError { throw coordinationError }
    guard let result else { throw CocoaError(.fileWriteUnknown) }
    return try result.get()
  }

  private static func writeIfChanged(_ bytes: Data, to destination: URL) throws {
    try rejectSymlink(destination)
    if (try? Data(contentsOf: destination)) != bytes {
      try bytes.write(to: destination, options: .atomic)
    }
  }

  private static func rejectSymlink(_ url: URL) throws {
    if (try? FileManager.default.destinationOfSymbolicLink(atPath: url.path)) != nil {
      throw ExportError.invalidPath
    }
  }

  private static func createDirectory(_ url: URL) throws {
    try rejectSymlink(url)
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
  }

  private static func validSegment(_ value: String) -> Bool {
    !value.isEmpty && !value.hasPrefix(".") && !value.contains("/") &&
      !value.contains("\\") && !value.contains("\0")
  }
}
