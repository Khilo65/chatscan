// Native HTTPS transport harness. Arguments: private pairing JSON file, new synthetic root, stop file.
import Foundation

@main struct ConnectionTransportSelfCheck {
  static func main() throws {
    guard CommandLine.arguments.count == 4 else { fatalError("Expected pairing file, new fixture root and stop file") }
    let manager = FileManager.default
    let pairingFile = URL(fileURLWithPath: CommandLine.arguments[1])
    let root = URL(fileURLWithPath: CommandLine.arguments[2])
    let stop = URL(fileURLWithPath: CommandLine.arguments[3])
    guard !manager.fileExists(atPath: root.path),
      let config = try JSONSerialization.jsonObject(with: Data(contentsOf: pairingFile)) as? [String: String],
      let uri = config["pairingUri"] else { fatalError("Expected fresh synthetic fixture and private pairing file") }
    try manager.createDirectory(at: root.appendingPathComponent("project-a/document-1/pages"), withIntermediateDirectories: true)
    try Data("synthetic-library".utf8).write(to: root.appendingPathComponent(".store-id"))
    try JSONSerialization.data(withJSONObject: ["projects": [["id": "project-a", "name": "Synthetic Project", "documents": ["document-1"]]], "names": ["document-1": "Synthetic Scan"], "numbers": ["document-1": 1]]).write(to: root.appendingPathComponent("index.json"))
    try JSONSerialization.data(withJSONObject: ["examId": "document-1", "captureSessionId": "capture-1", "pages": [["index": 0, "blobHash": "synthetic"]]]).write(to: root.appendingPathComponent("project-a/document-1/manifest.json"))
    try Data([1, 2, 3]).write(to: root.appendingPathComponent("project-a/document-1/pages/synthetic.jpg"))
    let client = ChatScanConnectionClient()
    let statusLock = NSLock()
    var pairFinished = false
    var pairFailed = false
    client.connect(uri, project: "project-a", projectName: "Synthetic Project", library: "synthetic-library", root: root) { error in
      statusLock.lock(); pairFinished = true; pairFailed = error != nil; statusLock.unlock()
      print(error == nil ? "CONNECTED" : "PAIR_FAILED"); fflush(stdout)
    }
    let deadline = Date().addingTimeInterval(60)
    while Date() < deadline && !manager.fileExists(atPath: stop.path) {
      RunLoop.current.run(until: Date().addingTimeInterval(0.05))
      statusLock.lock(); let failed = pairFinished && pairFailed; statusLock.unlock()
      if failed { exit(2) }
    }
    client.disconnect()
    RunLoop.current.run(until: Date().addingTimeInterval(0.5))
    if !manager.fileExists(atPath: stop.path) { print("TIMEOUT"); exit(3) }
    print("STOPPED")
  }
}
