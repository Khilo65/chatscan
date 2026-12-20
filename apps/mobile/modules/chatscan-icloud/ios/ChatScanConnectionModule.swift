import ExpoModulesCore
import Foundation

public class ChatScanConnectionModule: Module {
  private let client = ChatScanConnectionClient()
  public func definition() -> ModuleDefinition {
    Name("ChatScanConnection")
    AsyncFunction("connect") { (uri: String, project: String, name: String, library: String, promise: Promise) in
      do {
        let root = try FileManager.default.url(for: .documentDirectory, in: .userDomainMask, appropriateFor: nil, create: true).appendingPathComponent("ChatScan", isDirectory: true)
        self.client.connect(uri, project: project, projectName: name, library: library, root: root) { error in
          if error != nil { promise.reject("pairing-failed", "Could not pair. Check Wi-Fi and generate a fresh pairing code.") } else { promise.resolve(nil) }
        }
      } catch { promise.reject("pairing-failed", "Could not open the scan folder.") }
    }
    AsyncFunction("status") { (promise: Promise) in self.client.status { promise.resolve($0) } }
    Function("setActive") { (active: Bool) in self.client.setActive(active) }
    Function("disconnect") { self.client.disconnect() }
  }
}
