import AppKit
import Darwin

// Icon Composer exports a full-bleed marketing image. Legacy ICNS needs the
// macOS inset: a body of 824 px centered on a transparent 1024 px canvas.
// Round each inset onto its pixel grid, matching the system ICNS representations.
let arguments = Array(CommandLine.arguments.dropFirst())
let isDevIcon = arguments.count == 3 && arguments[2] == "--dev"
guard arguments.count == 2 || isDevIcon else {
    fputs("Usage: swift buildMacosIcon.swift <exported.png> <output.icns>\n", stderr)
    fputs("       swift buildMacosIcon.swift <release.icns> <output.icns> --dev\n", stderr)
    exit(1)
}

let fileManager = FileManager.default
let sourceURL = URL(fileURLWithPath: arguments[0])
let outputURL = URL(fileURLWithPath: arguments[1])
let temporaryDirectory = fileManager.temporaryDirectory
    .appendingPathComponent("abrys-icon-\(UUID().uuidString)")
let iconset = temporaryDirectory.appendingPathComponent("Abrys.iconset")
let releaseIconset = temporaryDirectory.appendingPathComponent("Release.iconset")

func convertIcon(_ arguments: [String]) throws {
    let iconutil = Process()
    iconutil.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
    iconutil.arguments = arguments
    try iconutil.run()
    iconutil.waitUntilExit()
    guard iconutil.terminationStatus == 0 else {
        throw NSError(domain: "MacosIcon", code: Int(iconutil.terminationStatus),
            userInfo: [NSLocalizedDescriptionKey: "iconutil failed to convert the icon."])
    }
}

func drawDevLabel(in context: CGContext, size: CGFloat) {
    let badge = CGRect(x: size * 0.39, y: size * 0.12, width: size * 0.47, height: size * 0.23)
    let cornerRadius = badge.height * 0.24
    let shape = CGPath(roundedRect: badge, cornerWidth: cornerRadius, cornerHeight: cornerRadius, transform: nil)
    context.setFillColor(red: 1, green: 0.72, blue: 0.23, alpha: 1)
    context.setStrokeColor(red: 0.06, green: 0.12, blue: 0.19, alpha: 1)
    context.setLineWidth(size * 0.014)
    context.addPath(shape)
    context.drawPath(using: .fillStroke)

    let label = NSAttributedString(string: "DEV", attributes: [
        .font: NSFont.systemFont(ofSize: size * 0.17, weight: .heavy),
        .foregroundColor: NSColor(srgbRed: 0.06, green: 0.12, blue: 0.19, alpha: 1),
    ])
    let labelSize = label.size()
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: false)
    label.draw(at: CGPoint(x: badge.midX - labelSize.width / 2, y: badge.midY - labelSize.height / 2))
    NSGraphicsContext.restoreGraphicsState()
}

do {
    try fileManager.createDirectory(at: iconset, withIntermediateDirectories: true)
    defer { try? fileManager.removeItem(at: temporaryDirectory) }

    if isDevIcon {
        try convertIcon(["-c", "iconset", "-o", releaseIconset.path, sourceURL.path])
    }
    guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) else {
        throw NSError(domain: "MacosIcon", code: 1)
    }

    for points in [16, 32, 128, 256, 512] {
        for scale in [1, 2] {
            let size = points * scale
            let suffix = scale == 2 ? "@2x" : ""
            let filename = "icon_\(points)x\(points)\(suffix).png"
            let imageURL = isDevIcon ? releaseIconset.appendingPathComponent(filename) : sourceURL
            let expectedSize = isDevIcon ? size : 1024
            guard let source = NSImage(contentsOf: imageURL),
                  let artwork = source.cgImage(forProposedRect: nil, context: nil, hints: nil),
                  artwork.width == expectedSize, artwork.height == expectedSize else {
                throw NSError(domain: "MacosIcon", code: 1,
                    userInfo: [NSLocalizedDescriptionKey: "Expected a \(expectedSize)×\(expectedSize) image at \(imageURL.path)."])
            }
            let inset = isDevIcon ? 0 : Int((Double(size) * 100 / 1024).rounded())
            guard let context = CGContext(data: nil, width: size, height: size,
                bitsPerComponent: 8, bytesPerRow: 0, space: colorSpace,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else {
                throw NSError(domain: "MacosIcon", code: 2)
            }
            context.interpolationQuality = .high
            context.draw(artwork, in: CGRect(x: inset, y: inset,
                width: size - inset * 2, height: size - inset * 2))
            if isDevIcon { drawDevLabel(in: context, size: CGFloat(size)) }
            guard let image = context.makeImage(),
                  let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) else {
                throw NSError(domain: "MacosIcon", code: 3)
            }
            try png.write(to: iconset.appendingPathComponent(filename))
        }
    }

    try convertIcon(["-c", "icns", "-o", outputURL.path, iconset.path])
    print("Created macOS ICNS: \(outputURL.path)")
} catch {
    fputs("\(error.localizedDescription)\n", stderr)
    exit(1)
}
