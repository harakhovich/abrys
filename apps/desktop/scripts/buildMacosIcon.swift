import AppKit
import Darwin

// Icon Composer exports a full-bleed marketing image. Legacy ICNS needs the
// macOS inset: a body of 824 px centered on a transparent 1024 px canvas.
// Round each inset onto its pixel grid, matching the system ICNS representations.
guard CommandLine.arguments.count == 3 else {
    fputs("Usage: swift buildMacosIcon.swift <exported.png> <output.icns>\n", stderr)
    exit(1)
}

let fileManager = FileManager.default
let sourceURL = URL(fileURLWithPath: CommandLine.arguments[1])
let outputURL = URL(fileURLWithPath: CommandLine.arguments[2])
let temporaryDirectory = fileManager.temporaryDirectory
    .appendingPathComponent("abrys-icon-\(UUID().uuidString)")
let iconset = temporaryDirectory.appendingPathComponent("Abrys.iconset")

do {
    try fileManager.createDirectory(at: iconset, withIntermediateDirectories: true)
    defer { try? fileManager.removeItem(at: temporaryDirectory) }

    guard let source = NSImage(contentsOf: sourceURL),
          let artwork = source.cgImage(forProposedRect: nil, context: nil, hints: nil),
          artwork.width == 1024, artwork.height == 1024,
          let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) else {
        throw NSError(domain: "MacosIcon", code: 1,
            userInfo: [NSLocalizedDescriptionKey: "Expected a 1024×1024 Icon Composer export."])
    }

    for points in [16, 32, 128, 256, 512] {
        for scale in [1, 2] {
            let size = points * scale
            let inset = Int((Double(size) * 100 / 1024).rounded())
            guard let context = CGContext(data: nil, width: size, height: size,
                bitsPerComponent: 8, bytesPerRow: 0, space: colorSpace,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else {
                throw NSError(domain: "MacosIcon", code: 2)
            }
            context.interpolationQuality = .high
            context.draw(artwork, in: CGRect(x: inset, y: inset,
                width: size - inset * 2, height: size - inset * 2))
            guard let image = context.makeImage(),
                  let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) else {
                throw NSError(domain: "MacosIcon", code: 3)
            }
            let suffix = scale == 2 ? "@2x" : ""
            try png.write(to: iconset.appendingPathComponent("icon_\(points)x\(points)\(suffix).png"))
        }
    }

    let iconutil = Process()
    iconutil.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
    iconutil.arguments = ["-c", "icns", "-o", outputURL.path, iconset.path]
    try iconutil.run()
    iconutil.waitUntilExit()
    guard iconutil.terminationStatus == 0 else {
        throw NSError(domain: "MacosIcon", code: Int(iconutil.terminationStatus),
            userInfo: [NSLocalizedDescriptionKey: "iconutil failed to create the ICNS file."])
    }
    print("Created macOS ICNS: \(outputURL.path)")
} catch {
    fputs("\(error.localizedDescription)\n", stderr)
    exit(1)
}
