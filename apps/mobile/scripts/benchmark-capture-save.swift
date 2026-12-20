// Mac ImageIO proxy of old resize/re-encode vs new byte-preserving JPEG save.
// This does not measure Expo bridge, camera shutter latency, or physical iPhone throughput.
import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers
import CryptoKit

@main struct CaptureSaveBenchmark {
  static func main() throws {
    let fm=FileManager.default
    let root=fm.temporaryDirectory.appendingPathComponent("chatscan-capture-bench-"+UUID().uuidString)
    try fm.createDirectory(at:root,withIntermediateDirectories:true)
    defer{try? fm.removeItem(at:root)}
    let width=4032,height=3024
    let context=CGContext(data:nil,width:width,height:height,bitsPerComponent:8,bytesPerRow:width*4,space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue)!
    context.setFillColor(CGColor(gray:0.93,alpha:1));context.fill(CGRect(x:0,y:0,width:width,height:height))
    // Deterministic synthetic handwriting-like line strokes; no user document or student data.
    var random:UInt64=73
    func next()->CGFloat{random=random &* 6364136223846793005 &+ 1;return CGFloat((random>>32)%1000)/1000}
    for row in 0..<60 {
      context.setStrokeColor(CGColor(gray:0.35+next()*0.3,alpha:1));context.setLineWidth(2+next()*2)
      context.beginPath();context.move(to:CGPoint(x:80,y:50+row*48))
      for step in 0..<250 {
        let x=CGFloat(80+step*15)
        let y=CGFloat(50+row*48)+next()*22
        context.addLine(to:CGPoint(x:x,y:y))
      }
      context.strokePath()
    }
    func jpeg(_ image:CGImage,_ quality:Double)->Data{
      let output=NSMutableData();let writer=CGImageDestinationCreateWithData(output,UTType.jpeg.identifier as CFString,1,nil)!
      CGImageDestinationAddImage(writer,image,[kCGImageDestinationLossyCompressionQuality:quality] as CFDictionary)
      precondition(CGImageDestinationFinalize(writer));return output as Data
    }
    let source=jpeg(context.makeImage()!,1)
    let sourceURL=root.appendingPathComponent("capture.jpg");try source.write(to:sourceURL)
    func digest(_ bytes:Data)->String{SHA256.hash(data:bytes).map{String(format:"%02x",$0)}.joined()}
    func run(_ mode:String,_ index:Int)throws->Double{
      let start=DispatchTime.now().uptimeNanoseconds
      let input=try Data(contentsOf:sourceURL)
      let bytes:Data
      if mode=="old" {
        let decoder=CGImageSourceCreateWithData(input as CFData,nil)!
        let image=CGImageSourceCreateThumbnailAtIndex(decoder,0,[kCGImageSourceCreateThumbnailFromImageAlways:true,kCGImageSourceThumbnailMaxPixelSize:1600,kCGImageSourceCreateThumbnailWithTransform:true] as CFDictionary)!
        bytes=jpeg(image,0.8)
      } else {bytes=input}
      let hash=digest(bytes)
      try bytes.write(to:root.appendingPathComponent(mode+"-"+String(index)+"-"+hash+".jpg"))
      return Double(DispatchTime.now().uptimeNanoseconds-start)/1e6
    }
    _=try run("old",-1);_=try run("new",-1)
    var old:[Double]=[],new:[Double]=[]
    for i in 0..<20{old.append(try run("old",i));new.append(try run("new",i))}
    let retained=try Data(contentsOf:root.appendingPathComponent("new-19-"+digest(source)+".jpg"))
    precondition(retained==source)
    func median(_ xs:[Double])->Double{let a=xs.sorted();return(a[9]+a[10])/2}
    let result:[String:Any]=["environment":"Mac ImageIO proxy; not physical iPhone/Expo capture performance","source":"synthetic 4032x3024 JPEG","sourceBytes":source.count,"sourceSha256":digest(source),"iterations":20,"oldResize1600Jpeg08MedianMs":median(old),"newByteCopySha256MedianMs":median(new),"medianSpeedup":median(old)/median(new),"newPreservesSourceBytes":true,"oldSamplesMs":old,"newSamplesMs":new]
    let output=try JSONSerialization.data(withJSONObject:result,options:[.prettyPrinted,.sortedKeys]);print(String(decoding:output,as:UTF8.self))
  }
}
