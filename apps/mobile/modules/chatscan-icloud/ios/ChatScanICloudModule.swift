import ExpoModulesCore
import Foundation

public class ChatScanICloudModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ChatScanICloud")

    AsyncFunction("exportLibrary") { (storeID: String) -> String in
      let manager = FileManager.default
      guard let container = manager.url(forUbiquityContainerIdentifier: "iCloud.app.chatscan.ios") else {
        return "unavailable"
      }
      let source = try manager.url(for: .documentDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        .appendingPathComponent("ChatScan", isDirectory: true)
      let target = container.appendingPathComponent("Documents/ChatScan", isDirectory: true)
      let report = try ChatScanICloudExport.publish(source: source, target: target, storeID: storeID)
      return report.conflicts > 0 ? "conflict" : (report.count == 0 ? "waiting" : "exported")
    }.runOnQueue(DispatchQueue(label: "app.chatscan.icloud-export"))
  }
}
