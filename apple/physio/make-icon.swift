import AppKit

let destination = CommandLine.arguments[1]
for size in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let pixels = size * scale
        let image = NSImage(size: NSSize(width: pixels, height: pixels), flipped: false) { _ in
            let side = CGFloat(pixels)
            NSColor(calibratedRed: 0.04, green: 0.21, blue: 0.24, alpha: 1).setFill()
            NSBezierPath(roundedRect: NSRect(x: side * 0.04, y: side * 0.04, width: side * 0.92, height: side * 0.92),
                         xRadius: side * 0.20, yRadius: side * 0.20).fill()
            NSColor(calibratedRed: 0.47, green: 0.94, blue: 0.77, alpha: 1).setStroke()
            let motion = NSBezierPath()
            motion.move(to: NSPoint(x: side * 0.21, y: side * 0.61))
            motion.curve(to: NSPoint(x: side * 0.79, y: side * 0.71),
                         controlPoint1: NSPoint(x: side * 0.45, y: side * 0.47),
                         controlPoint2: NSPoint(x: side * 0.66, y: side * 0.54))
            motion.move(to: NSPoint(x: side * 0.51, y: side * 0.53))
            motion.line(to: NSPoint(x: side * 0.27, y: side * 0.23))
            motion.move(to: NSPoint(x: side * 0.44, y: side * 0.44))
            motion.curve(to: NSPoint(x: side * 0.72, y: side * 0.22),
                         controlPoint1: NSPoint(x: side * 0.59, y: side * 0.45),
                         controlPoint2: NSPoint(x: side * 0.69, y: side * 0.37))
            motion.lineWidth = side * 0.072
            motion.lineCapStyle = .round
            motion.stroke()
            NSColor.white.setFill()
            NSBezierPath(ovalIn: NSRect(x: side * 0.41, y: side * 0.65, width: side * 0.16, height: side * 0.16)).fill()
            return true
        }
        let bitmap = NSBitmapImageRep(data: image.tiffRepresentation!)!
        let suffix = scale == 2 ? "@2x" : ""
        try bitmap.representation(using: .png, properties: [:])!.write(to:
            URL(filePath: destination).appending(path: "icon_\(size)x\(size)\(suffix).png"))
    }
}
