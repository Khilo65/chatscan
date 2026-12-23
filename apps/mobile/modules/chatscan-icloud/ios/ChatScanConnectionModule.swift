import ExpoModulesCore
import Foundation
import UIKit

public class ChatScanConnectionModule: Module {
  private let client = ChatScanConnectionClient()
  private func scanFolder() throws -> URL {
    try FileManager.default.url(for: .documentDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
      .appendingPathComponent("ChatScan", isDirectory: true)
  }
  public func definition() -> ModuleDefinition {
    Name("ChatScanConnection")
    AsyncFunction("connect") { (uri: String, project: String, name: String, library: String, promise: Promise) in
      do {
        let root = try self.scanFolder()
        self.client.connect(uri, project: project, projectName: name, library: library, root: root) { error in
          if error != nil { promise.reject("pairing-failed", "Could not pair. Check Wi-Fi and generate a fresh pairing code.") } else { promise.resolve(nil) }
        }
      } catch { promise.reject("pairing-failed", "Could not open the scan folder.") }
    }
    AsyncFunction("status") { (promise: Promise) in self.client.status { promise.resolve($0) } }
    Function("setActive") { (active: Bool) in self.client.setActive(active, root: try? self.scanFolder()) }
    OnDestroy { self.client.setActive(false) }
    Function("resume") { self.client.resume() }
    Function("forget") { self.client.forget() }
    AsyncFunction("copyToClipboard") { (value: String) in
      UIPasteboard.general.string = value
    }.runOnQueue(.main)
    Function("disconnect") { self.client.disconnect() }
  }
}
