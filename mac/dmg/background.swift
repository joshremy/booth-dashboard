// Draws the picture behind the Booth Dashboard disk image window (mac/package.sh runs it).
//   swiftc … background.swift -o draw && ./draw <output folder>
// Makes background.png (1x) and background@2x.png (Retina). package.sh combines them into one TIFF.
// The layout matches the icon positions package.sh gives Finder (window content 720 × 440 points).
import AppKit

let W: CGFloat = 720, H: CGFloat = 440
let appCenter = NSPoint(x: 190, y: 165), appsCenter = NSPoint(x: 530, y: 165)
let pageCenter = NSPoint(x: 600, y: 338)   // "Finish installing.html"
let accent = NSColor(srgbRed: 0.18, green: 0.45, blue: 0.95, alpha: 1)
let ink = NSColor(srgbRed: 0.11, green: 0.13, blue: 0.17, alpha: 1)
let muted = NSColor(srgbRed: 0.38, green: 0.42, blue: 0.49, alpha: 1)

func text(_ s: String, _ font: NSFont, _ color: NSColor, at p: NSPoint, width: CGFloat, align: NSTextAlignment = .left) {
  let para = NSMutableParagraphStyle(); para.alignment = align; para.lineSpacing = 2
  NSAttributedString(string: s, attributes: [.font: font, .foregroundColor: color, .paragraphStyle: para])
    .draw(with: NSRect(x: p.x, y: p.y, width: width, height: 200), options: [.usesLineFragmentOrigin])
}

func badge(_ n: String, at c: NSPoint) {
  accent.setFill()
  NSBezierPath(ovalIn: NSRect(x: c.x - 12, y: c.y - 12, width: 24, height: 24)).fill()
  text(n, .systemFont(ofSize: 14, weight: .bold), .white, at: NSPoint(x: c.x - 12, y: c.y - 9), width: 24, align: .center)
}

func draw() {
  // Soft light background
  NSGradient(starting: NSColor(srgbRed: 0.97, green: 0.975, blue: 0.985, alpha: 1),
             ending: NSColor(srgbRed: 0.90, green: 0.92, blue: 0.95, alpha: 1))!
    .draw(in: NSRect(x: 0, y: 0, width: W, height: H), angle: 90)

  // Title
  text("Install Booth Dashboard", .systemFont(ofSize: 22, weight: .semibold), ink, at: NSPoint(x: 0, y: 26), width: W, align: .center)

  // Step 1: arrow from the app to Applications
  let y = appCenter.y - 4
  let x0 = appCenter.x + 74, x1 = appsCenter.x - 74
  let shaft = NSBezierPath()
  shaft.move(to: NSPoint(x: x0, y: y)); shaft.line(to: NSPoint(x: x1 - 16, y: y))
  shaft.lineWidth = 6; shaft.lineCapStyle = .round
  accent.setStroke(); shaft.stroke()
  let head = NSBezierPath()
  head.move(to: NSPoint(x: x1, y: y)); head.line(to: NSPoint(x: x1 - 22, y: y - 15)); head.line(to: NSPoint(x: x1 - 22, y: y + 15)); head.close()
  accent.setFill(); head.fill()
  // centred under the arrow: badge, gap, then the words
  let step1 = "Drag Booth Dashboard onto Applications"
  let step1Font = NSFont.systemFont(ofSize: 15, weight: .semibold)
  let w1 = (step1 as NSString).size(withAttributes: [.font: step1Font]).width
  let left = (appCenter.x + appsCenter.x) / 2 - (24 + 8 + w1) / 2
  badge("1", at: NSPoint(x: left + 12, y: 256))
  text(step1, step1Font, ink, at: NSPoint(x: left + 32, y: 246), width: w1 + 10)

  // Step 2: a panel pointing at "Finish installing", which has the Terminal command and a Copy button
  let panel = NSRect(x: 28, y: 284, width: W - 56, height: 130)
  NSColor.white.withAlphaComponent(0.85).setFill()
  let pp = NSBezierPath(roundedRect: panel, xRadius: 14, yRadius: 14); pp.fill()
  NSColor(srgbRed: 0.80, green: 0.83, blue: 0.88, alpha: 1).setStroke(); pp.lineWidth = 1; pp.stroke()

  let step2 = "Double-click “Finish installing” and follow the steps"
  let w2 = (step2 as NSString).size(withAttributes: [.font: step1Font]).width
  badge("2", at: NSPoint(x: 62, y: pageCenter.y - 4))
  text(step2, step1Font, ink, at: NSPoint(x: 86, y: pageCenter.y - 14), width: w2 + 10)
  // small arrow to the page's icon
  let ay = pageCenter.y - 4, ax0 = 86 + w2 + 16, ax1 = pageCenter.x - 56
  let a = NSBezierPath()
  a.move(to: NSPoint(x: ax0, y: ay)); a.line(to: NSPoint(x: ax1 - 10, y: ay))
  a.lineWidth = 4; a.lineCapStyle = .round
  accent.setStroke(); a.stroke()
  let ah = NSBezierPath()
  ah.move(to: NSPoint(x: ax1, y: ay)); ah.line(to: NSPoint(x: ax1 - 14, y: ay - 10)); ah.line(to: NSPoint(x: ax1 - 14, y: ay + 10)); ah.close()
  accent.setFill(); ah.fill()
}

func png(scale: CGFloat, to url: URL) {
  let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(W * scale), pixelsHigh: Int(H * scale),
                             bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                             colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  rep.size = NSSize(width: W, height: H)
  NSGraphicsContext.saveGraphicsState()
  let ctx = NSGraphicsContext(bitmapImageRep: rep)!
  NSGraphicsContext.current = ctx
  // Draw top-down, like Finder's icon positions.
  ctx.cgContext.translateBy(x: 0, y: H); ctx.cgContext.scaleBy(x: 1, y: -1)
  NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx.cgContext, flipped: true)
  draw()
  NSGraphicsContext.restoreGraphicsState()
  try! rep.representation(using: .png, properties: [:])!.write(to: url)
}

let out = URL(fileURLWithPath: CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : ".")
png(scale: 1, to: out.appendingPathComponent("background.png"))
png(scale: 2, to: out.appendingPathComponent("background@2x.png"))
