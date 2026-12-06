import Cocoa
import CoreGraphics

let size = 1024
let colorSpace = CGColorSpaceCreateDeviceRGB()
guard let ctx = CGContext(
    data: nil,
    width: size,
    height: size,
    bitsPerComponent: 8,
    bytesPerRow: 0,
    space: colorSpace,
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
) else {
    fatalError("Failed to create CGContext")
}

let rect = CGRect(x: 0, y: 0, width: size, height: size)

// macOS squircle-like rounded background (inset 64px for standard macOS icon margin)
let iconRect = rect.insetBy(dx: 64, dy: 64)
let cornerRadius: CGFloat = 200
let bgPath = CGPath(roundedRect: iconRect, cornerWidth: cornerRadius, cornerHeight: cornerRadius, transform: nil)

ctx.saveGState()
ctx.addPath(bgPath)
ctx.clip()

// Deep slate-navy gradient background
let bgColors = [
    CGColor(red: 0.045, green: 0.075, blue: 0.145, alpha: 1.0),
    CGColor(red: 0.09, green: 0.14, blue: 0.25, alpha: 1.0)
] as CFArray
if let gradient = CGGradient(colorsSpace: colorSpace, colors: bgColors, locations: [0.0, 1.0]) {
    ctx.drawLinearGradient(
        gradient,
        start: CGPoint(x: 512, y: 960),
        end: CGPoint(x: 512, y: 64),
        options: []
    )
}

// Subtle inner highlight border
ctx.setStrokeColor(CGColor(red: 0.22, green: 0.74, blue: 0.97, alpha: 0.28))
ctx.setLineWidth(6)
ctx.addPath(bgPath)
ctx.strokePath()

let center = CGPoint(x: 512, y: 512)

// Concentric radar / network rings
let ringRadii: [(CGFloat, CGFloat)] = [(310, 0.18), (225, 0.30), (140, 0.45)]
for (r, alpha) in ringRadii {
    ctx.setStrokeColor(CGColor(red: 0.22, green: 0.74, blue: 0.97, alpha: alpha))
    ctx.setLineWidth(4)
    ctx.addEllipse(in: CGRect(x: center.x - r, y: center.y - r, width: r * 2, height: r * 2))
    ctx.strokePath()
}

// Shield / Pulse waveform across center
let pulsePath = CGMutablePath()
pulsePath.move(to: CGPoint(x: 202, y: 512))
pulsePath.addLine(to: CGPoint(x: 340, y: 512))
pulsePath.addLine(to: CGPoint(x: 405, y: 660))
pulsePath.addLine(to: CGPoint(x: 485, y: 330))
pulsePath.addLine(to: CGPoint(x: 565, y: 620))
pulsePath.addLine(to: CGPoint(x: 625, y: 455))
pulsePath.addLine(to: CGPoint(x: 685, y: 512))
pulsePath.addLine(to: CGPoint(x: 822, y: 512))

// Glow behind pulse
ctx.saveGState()
ctx.setShadow(offset: .zero, blur: 28, color: CGColor(red: 0.22, green: 0.74, blue: 0.97, alpha: 0.95))
ctx.setStrokeColor(CGColor(red: 0.22, green: 0.82, blue: 0.98, alpha: 1.0))
ctx.setLineWidth(28)
ctx.setLineCap(.round)
ctx.setLineJoin(.round)
ctx.addPath(pulsePath)
ctx.strokePath()
ctx.restoreGState()

// Crisp bright core line
ctx.setStrokeColor(CGColor(red: 0.88, green: 0.97, blue: 1.0, alpha: 1.0))
ctx.setLineWidth(12)
ctx.setLineCap(.round)
ctx.setLineJoin(.round)
ctx.addPath(pulsePath)
ctx.strokePath()

// Green live status dot in top-right of radar
let dotCenter = CGPoint(x: 730, y: 730)
ctx.saveGState()
ctx.setShadow(offset: .zero, blur: 22, color: CGColor(red: 0.13, green: 0.77, blue: 0.37, alpha: 0.95))
ctx.setFillColor(CGColor(red: 0.13, green: 0.82, blue: 0.40, alpha: 1.0))
ctx.fillEllipse(in: CGRect(x: dotCenter.x - 28, y: dotCenter.y - 28, width: 56, height: 56))
ctx.restoreGState()

ctx.restoreGState()

guard let image = ctx.makeImage() else {
    fatalError("Failed to make CGImage")
}
let rep = NSBitmapImageRep(cgImage: image)
guard let pngData = rep.representation(using: .png, properties: [:]) else {
    fatalError("Failed to encode PNG")
}
let outPath = CommandLine.arguments[1]
try pngData.write(to: URL(fileURLWithPath: outPath))
print("Generated icon PNG at \(outPath)")
