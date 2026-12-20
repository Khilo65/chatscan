// Synthetic-only native exporter regression checks. Compile alongside ChatScanICloudExport.swift.
import Foundation
import CryptoKit

@main struct StorageSelfcheck {
  static func main() throws {
    let fm = FileManager.default
    let root = fm.temporaryDirectory.appendingPathComponent("chatscan-storage-check-" + UUID().uuidString)
    try fm.createDirectory(at: root, withIntermediateDirectories: true)
    defer { try? fm.removeItem(at: root) }
    let source = root.appendingPathComponent("source")
    let target = root.appendingPathComponent("cloud/ChatScan")
    let doc = source.appendingPathComponent("project-001/doc-001")
    let output = target.appendingPathComponent("project-001/doc-001")
    try fm.createDirectory(at: doc.appendingPathComponent("pages"), withIntermediateDirectories: true)
    try fm.createDirectory(at: doc.appendingPathComponent("originals"), withIntermediateDirectories: true)
    let jpeg = Data([255,216,255,217]); let png = Data([137,80,78,71,13,10,26,10])
    func hash(_ data: Data) -> String { SHA256.hash(data:data).map{String(format:"%02x",$0)}.joined() }
    let jpegHash=hash(jpeg);let pngHash=hash(png)
    try jpeg.write(to:doc.appendingPathComponent("pages/"+jpegHash+".jpg"))
    try png.write(to:doc.appendingPathComponent("originals/"+pngHash+".png"))
    try Data(#"{"projects":[{"id":"project-001","documents":["doc-001"]}]}"#.utf8).write(to:source.appendingPathComponent("index.json"))
    let manifest=Data("{\"pages\":[{\"blobHash\":\"\(jpegHash)\",\"source\":{\"blobHash\":\"\(pngHash)\",\"fileName\":\"\(pngHash).png\"}}]}".utf8)
    try manifest.write(to:doc.appendingPathComponent("manifest.json"))
    let first=try ChatScanICloudExport.publish(source:source,target:target,storeID:"synthetic-library")
    precondition(first.count==1 && first.conflicts==0)
    let exportedSource=try Data(contentsOf:output.appendingPathComponent("originals/"+pngHash+".png"))
    precondition(exportedSource==png)
    try Data("one consolidated transcript".utf8).write(to:output.appendingPathComponent("transcript.md"))
    let second=try ChatScanICloudExport.publish(source:source,target:target,storeID:"synthetic-library")
    precondition(second.count==1 && second.conflicts==0)
    let external=Data("{\"pages\":[],\"external\":true}".utf8)
    try external.write(to:output.appendingPathComponent("manifest.json"))
    let conflict=try ChatScanICloudExport.publish(source:source,target:target,storeID:"synthetic-library")
    precondition(conflict.conflicts==1 && conflict.count==0)
    let current=try Data(contentsOf:output.appendingPathComponent("manifest.json"))
    precondition(current==external)
    let proposal=try Data(contentsOf:output.appendingPathComponent("sync-conflicts/phone-"+hash(manifest)+".json"))
    precondition(proposal==manifest)
    let transcript=try String(contentsOf:output.appendingPathComponent("transcript.md"),encoding:.utf8)
    precondition(transcript=="one consolidated transcript")
    // An older unclaimed cloud manifest receives the same conservative treatment.
    try fm.removeItem(at:output.appendingPathComponent(".phone-manifest.sha256"))
    let legacy=try ChatScanICloudExport.publish(source:source,target:target,storeID:"synthetic-library")
    precondition(legacy.conflicts==1)
    let traversal=Data("{\"pages\":[{\"blobHash\":\"\(jpegHash)\",\"source\":{\"blobHash\":\"\(pngHash)\",\"fileName\":\"../other.png\"}}]}".utf8)
    try traversal.write(to:doc.appendingPathComponent("manifest.json"))
    do { _ = try ChatScanICloudExport.publish(source:source,target:target,storeID:"synthetic-library");fatalError("unsafe source accepted") }
    catch { /* expected invalid path */ }
    print("PASS native exporter: byte-exact retained source, ordinary agent output, repeat export, changed/legacy manifest conflict preservation, unsafe source rejection.")
  }
}
