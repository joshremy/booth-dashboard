// person-detect: finds people and their body landmarks in camera pictures, for auto tracking.
// Built into bin/person-detect by vision/build.sh (the app keeps it in Contents/MacOS).
//
// Reads pictures from stdin, each one as:
//   [UInt32 big-endian: byte count of what follows] [UInt32 big-endian: id] [JPEG bytes]
// Bit 31 of the id asks for each person's look too (a fingerprint of their clothes, build and
// colouring, for telling people apart; it is not face recognition and names no one).
// Writes one JSON line per picture to stdout:
//   {"id":n,"w":960,"h":540,"people":[{"box":[x,y,w,h],"core":[x,y,w,h],"eye":[x,y],"scale":0.2,
//     "hips":true,"ankles":false,"facing":0,"span":1.9,"outline":false,"look":"<base64 Float32>"}]}
// Coordinates are 0 to 1 with the origin top left. Exits when stdin closes.
//
// The detection is ported from Churchfront Video's tracker (Sources/CueVideo/Tracker.swift and
// Identity.swift, Apache License 2.0, github.com/Churchfront/churchfront-video).

import Foundation
import Vision
import CoreGraphics
import ImageIO

struct Person {
  var box: CGRect
  var core: CGRect
  var eye: CGPoint
  var scale: Double?
  var hips = false
  var ankles = false
  var facing = 0
  var span: Double?
  var outline = false
  var look: String?
}

func readExactly(_ n: Int) -> Data? {
  var out = Data()
  while out.count < n {
    let chunk = FileHandle.standardInput.readData(ofLength: n - out.count)
    if chunk.isEmpty { return nil }
    out.append(chunk)
  }
  return out
}

func u32(_ d: Data, _ at: Int) -> UInt32 {
  let b = [UInt8](d[d.startIndex + at ..< d.startIndex + at + 4])
  return UInt32(b[0]) << 24 | UInt32(b[1]) << 16 | UInt32(b[2]) << 8 | UInt32(b[3])
}

func decode(_ jpeg: Data) -> CGImage? {
  guard let src = CGImageSourceCreateWithData(jpeg as CFData, nil) else { return nil }
  return CGImageSourceCreateImageAtIndex(src, 0, nil)
}

/// What whoever is inside `box` looks like, as a unit-length vector (base64 Float32), or nil
/// when they're too small to tell.
func look(_ img: CGImage, _ box: CGRect) -> String? {
  let w = CGFloat(img.width), h = CGFloat(img.height)
  // The middle of the box: arms held out reach into the background on both sides.
  let core = box.insetBy(dx: box.width * 0.1, dy: 0)
  let r = CGRect(x: core.minX * w, y: core.minY * h, width: core.width * w, height: core.height * h)
    .integral.intersection(CGRect(x: 0, y: 0, width: w, height: h))
  guard !r.isNull, r.width >= 20, r.height >= 24, let crop = img.cropping(to: r) else { return nil }
  let req = VNGenerateImageFeaturePrintRequest()
  if #available(macOS 14.0, *) { req.revision = 2 }  // distances only compare within one revision
  do { try VNImageRequestHandler(cgImage: crop, options: [:]).perform([req]) } catch { return nil }
  guard let o = req.results?.first as? VNFeaturePrintObservation else { return nil }
  var v: [Float] = []
  if o.elementType == .float {
    v = o.data.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) }
  } else if o.elementType == .double {
    v = o.data.withUnsafeBytes { $0.bindMemory(to: Double.self).map { Float($0) } }
  }
  guard !v.isEmpty else { return nil }
  let n = sqrt(v.reduce(Float(0)) { $0 + $1 * $1 })
  if n > 0 { v = v.map { $0 / n } }
  return v.withUnsafeBufferPointer { Data(buffer: $0) }.base64EncodedString()
}

func detect(_ img: CGImage, looks: Bool) -> [Person] {
  let pose = VNDetectHumanBodyPoseRequest()
  let rects = VNDetectHumanRectanglesRequest()
  rects.upperBodyOnly = true
  do { try VNImageRequestHandler(cgImage: img, options: [:]).perform([pose, rects]) } catch { return [] }
  let aspect = Double(img.width) / Double(max(1, img.height))

  var found: [Person] = []
  for o in pose.results ?? [] {
    guard let pts = try? o.recognizedPoints(.all) else { continue }
    func at(_ j: VNHumanBodyPoseObservation.JointName, _ min: Float = 0.3) -> CGPoint? {
      guard let p = pts[j], p.confidence >= min else { return nil }
      return CGPoint(x: p.location.x, y: 1 - p.location.y)
    }
    func mid(_ a: CGPoint?, _ b: CGPoint?) -> CGPoint? {
      if let a = a, let b = b { return CGPoint(x: (a.x + b.x) / 2, y: (a.y + b.y) / 2) }
      return a ?? b
    }
    let eyes = mid(at(.leftEye), at(.rightEye))
    let ears = mid(at(.leftEar), at(.rightEar))
    guard let eye = eyes ?? at(.nose) ?? ears else { continue }
    let ls = at(.leftShoulder), rs = at(.rightShoulder)
    let shoulders = mid(ls, rs) ?? at(.neck)
    let all = pts.values.filter { $0.confidence >= 0.3 }.map { CGPoint(x: $0.location.x, y: 1 - $0.location.y) }
    guard let minX = all.map({ $0.x }).min(), let maxX = all.map({ $0.x }).max(), let maxY = all.map({ $0.y }).max() else { continue }
    // Shot size in one unit (the eyes-to-shoulders drop), measured from the longest span in view:
    // eyes to ankles is about 7.8 of them on a standing adult, eyes to hips about 3.7.
    let hip = mid(at(.leftHip), at(.rightHip)) ?? at(.root)
    let ankle = mid(at(.leftAnkle), at(.rightAnkle))
    var long: [Double] = []
    if let a = ankle, a.y - eye.y > 0.05 { long.append(Double(a.y - eye.y) / 7.8) }
    if let hp = hip, hp.y - eye.y > 0.03 { long.append(Double(hp.y - eye.y) / 3.7) }
    var short: Double? = nil
    if let s = shoulders, Double(s.y - eye.y) > 0.01 { short = Double(s.y - eye.y) }
    let scale: Double? = long.max() ?? short
    // The top of the head is about half the eyes-to-shoulders drop above the eyes.
    let top = eye.y - CGFloat(scale ?? 0.05) * 0.6
    // Head and torso, without arms or legs: a raised arm widens the whole body's box but not this.
    let trunk = [eye, shoulders, ls, rs, hip, at(.leftHip), at(.rightHip), at(.nose), at(.leftEar), at(.rightEar)].compactMap { $0 }
    let tMinX = trunk.map({ $0.x }).min() ?? eye.x, tMaxX = trunk.map({ $0.x }).max() ?? eye.x
    let tMaxY = trunk.map({ $0.y }).max() ?? eye.y
    let pad = CGFloat(shoulders == nil ? (scale ?? 0.05) : 0)
    let core = CGRect(x: tMinX - pad, y: top, width: max(0.02, tMaxX - tMinX + pad * 2), height: max(0.02, tMaxY - top))
    var p = Person(box: CGRect(x: minX, y: top, width: max(0.02, maxX - minX), height: max(0.02, maxY - top)),
                   core: core, eye: eye, scale: scale)
    p.hips = at(.root) != nil || at(.leftHip) != nil || at(.rightHip) != nil
    p.ankles = at(.leftAnkle) != nil || at(.rightAnkle) != nil
    // Facing: the nose sits off the line between the shoulders on the side they face.
    if let nose = at(.nose), let l = ls, let r = rs {
      let w = abs(l.x - r.x)
      let off = (nose.x - (l.x + r.x) / 2) / max(w, 0.01)
      if w > 0.02, abs(off) > 0.3 { p.facing = off > 0 ? 1 : -1 }
    } else if at(.leftEar) != nil, at(.rightEar) == nil, let n = at(.nose), let e = at(.leftEar) {
      p.facing = n.x > e.x ? 1 : -1  // profile: only one ear shows
    } else if at(.rightEar) != nil, at(.leftEar) == nil, let n = at(.nose), let e = at(.rightEar) {
      p.facing = n.x > e.x ? 1 : -1
    }
    // Shoulder to shoulder against the eyes-to-shoulders drop, both in frame heights.
    if let l = ls, let r = rs, let sc = scale, sc > 0.005 { p.span = Double(abs(l.x - r.x)) * aspect / sc }
    found.append(p)
  }
  // People too small or turned away for landmarks still show as a body: follow them by outline.
  for r in rects.results ?? [] where r.confidence > 0.3 {
    let b = r.boundingBox
    let box = CGRect(x: b.minX, y: 1 - b.maxY, width: b.width, height: b.height)
    if found.contains(where: { $0.box.intersects(box) && box.contains($0.eye) }) { continue }
    var p = Person(box: box, core: box, eye: CGPoint(x: box.midX, y: box.minY + box.height * 0.12), scale: nil)
    p.outline = true
    found.append(p)
  }
  if looks {
    let biggest = found.indices.sorted { found[$0].box.width * found[$0].box.height > found[$1].box.width * found[$1].box.height }
    for i in biggest.prefix(6) { found[i].look = look(img, found[i].box) }
  }
  return found
}

func n4(_ v: CGFloat) -> String { String(format: "%.4f", Double(v)) }
func rect(_ r: CGRect) -> String { "[\(n4(r.minX)),\(n4(r.minY)),\(n4(r.width)),\(n4(r.height))]" }

func json(_ id: UInt32, _ img: CGImage?, _ people: [Person]) -> String {
  var parts: [String] = []
  for p in people {
    var s = "{\"box\":\(rect(p.box)),\"core\":\(rect(p.core)),\"eye\":[\(n4(p.eye.x)),\(n4(p.eye.y))]"
    s += ",\"scale\":" + (p.scale.map { String(format: "%.4f", $0) } ?? "null")
    s += ",\"hips\":\(p.hips),\"ankles\":\(p.ankles),\"facing\":\(p.facing)"
    s += ",\"span\":" + (p.span.map { String(format: "%.3f", $0) } ?? "null")
    s += ",\"outline\":\(p.outline)"
    if let l = p.look { s += ",\"look\":\"\(l)\"" }
    parts.append(s + "}")
  }
  return "{\"id\":\(id),\"w\":\(img?.width ?? 0),\"h\":\(img?.height ?? 0),\"people\":[\(parts.joined(separator: ","))]}\n"
}

signal(SIGPIPE, SIG_IGN)
let out = FileHandle.standardOutput
while true {
  guard let head = readExactly(4) else { break }
  let n = Int(u32(head, 0))
  guard n >= 4, n < 64 * 1024 * 1024, let body = readExactly(n) else { break }
  let raw = u32(body, 0)
  let id = raw & 0x7FFF_FFFF
  let wantLooks = raw & 0x8000_0000 != 0
  var line: String
  if let img = decode(body.subdata(in: body.startIndex + 4 ..< body.endIndex)) {
    line = autoreleasepool { json(id, img, detect(img, looks: wantLooks)) }
  } else {
    line = json(id, nil, [])
  }
  out.write(line.data(using: .utf8)!)
}
