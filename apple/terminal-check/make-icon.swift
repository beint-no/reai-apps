import AppKit

let directory = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
for size in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let pixels = size * scale
        let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels,
            bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
            colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
        let ratio = CGFloat(pixels) / 100
        NSGraphicsContext.current!.cgContext.scaleBy(x: ratio, y: ratio)
        func tile(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ r: CGFloat, _ color: NSColor) {
            color.setFill()
            NSBezierPath(roundedRect: NSRect(x: x, y: y, width: w, height: h), xRadius: r, yRadius: r).fill()
        }
        let ink = NSColor(srgbRed: 0.04, green: 0.23, blue: 0.23, alpha: 1)
        tile(0, 0, 100, 100, 22, ink)
        tile(24, 12, 52, 76, 9, .white)
        tile(30, 46, 40, 35, 5, NSColor(srgbRed: 0.35, green: 0.91, blue: 0.71, alpha: 1))
        let check = NSBezierPath()
        check.move(to: NSPoint(x: 39, y: 64))
        check.line(to: NSPoint(x: 47, y: 56))
        check.line(to: NSPoint(x: 61, y: 71))
        check.lineWidth = 5
        check.lineCapStyle = .round
        check.lineJoinStyle = .round
        ink.setStroke()
        check.stroke()
        for x in [31, 45, 59] {
            for y in [22, 33] { tile(CGFloat(x), CGFloat(y), 10, 6, 3, ink) }
        }
        NSGraphicsContext.restoreGraphicsState()
        try bitmap.representation(using: .png, properties: [:])!.write(
            to: directory.appending(path: "icon_\(size)x\(size)\(scale == 2 ? "@2x" : "").png"))
    }
}
