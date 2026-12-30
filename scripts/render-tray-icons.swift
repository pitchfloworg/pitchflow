#!/usr/bin/env swift
import AppKit
import Foundation

struct BarSpec {
  let x: CGFloat
  let ySVG: CGFloat
  let w: CGFloat
  let h: CGFloat
  let r: CGFloat
  let alpha: CGFloat
  let isCenter: Bool
}

let bars: [BarSpec] = [
  BarSpec(x: 1.0, ySVG: 7.0, w: 2.0, h: 4.0, r: 1.0, alpha: 0.72, isCenter: false),
  BarSpec(x: 4.5, ySVG: 4.5, w: 2.0, h: 9.0, r: 1.0, alpha: 0.88, isCenter: false),
  BarSpec(x: 8.0, ySVG: 2.0, w: 2.0, h: 14.0, r: 1.0, alpha: 1.00, isCenter: true),
  BarSpec(x: 11.5, ySVG: 5.0, w: 2.0, h: 8.0, r: 1.0, alpha: 0.88, isCenter: false),
  BarSpec(x: 15.0, ySVG: 7.5, w: 2.0, h: 3.0, r: 1.0, alpha: 0.72, isCenter: false)
]

let vermilion = NSColor(
  srgbRed: 1.0,
  green: 86.0 / 255.0,
  blue: 38.0 / 255.0,
  alpha: 1.0
)

func renderTrayIcon(outputPath: String, scale: Int, active: Bool) throws {
  let logicalSize: CGFloat = 18.0
  let pixelSize = Int(logicalSize) * scale

  guard let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil,
    pixelsWide: pixelSize,
    pixelsHigh: pixelSize,
    bitsPerSample: 8,
    samplesPerPixel: 4,
    hasAlpha: true,
    isPlanar: false,
    colorSpaceName: .deviceRGB,
    bytesPerRow: 0,
    bitsPerPixel: 0
  ) else {
    throw NSError(domain: "PitchFlowTray", code: 1, userInfo: [NSLocalizedDescriptionKey: "Failed to allocate bitmap"])
  }
  rep.size = NSSize(width: logicalSize, height: logicalSize)

  guard let ctx = NSGraphicsContext(bitmapImageRep: rep) else {
    throw NSError(domain: "PitchFlowTray", code: 2, userInfo: [NSLocalizedDescriptionKey: "Failed to create graphics context"])
  }

  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = ctx
  ctx.shouldAntialias = true
  ctx.imageInterpolation = .high

  NSColor.clear.setFill()
  NSRect(x: 0, y: 0, width: logicalSize, height: logicalSize).fill()

  for bar in bars {
    let yCG = logicalSize - bar.ySVG - bar.h
    let rect = NSRect(x: bar.x, y: yCG, width: bar.w, height: bar.h)
    let path = NSBezierPath(roundedRect: rect, xRadius: bar.r, yRadius: bar.r)

    if active && bar.isCenter {
      vermilion.withAlphaComponent(bar.alpha).setFill()
    } else if active {
      NSColor(srgbRed: 0.92, green: 0.90, blue: 0.87, alpha: bar.alpha).setFill()
    } else {
      NSColor(srgbRed: 0.0, green: 0.0, blue: 0.0, alpha: bar.alpha).setFill()
    }
    path.fill()
  }

  if active {
    let cx: CGFloat = 15.5
    let cySVG: CGFloat = 3.5
    let radius: CGFloat = 1.6
    let cyCG = logicalSize - cySVG
    let dotRect = NSRect(x: cx - radius, y: cyCG - radius, width: radius * 2, height: radius * 2)
    vermilion.setFill()
    NSBezierPath(ovalIn: dotRect).fill()
  }

  NSGraphicsContext.restoreGraphicsState()

  guard let pngData = rep.representation(using: .png, properties: [:]) else {
    throw NSError(domain: "PitchFlowTray", code: 3, userInfo: [NSLocalizedDescriptionKey: "Failed to encode PNG"])
  }

  let outURL = URL(fileURLWithPath: outputPath)
  try FileManager.default.createDirectory(
    at: outURL.deletingLastPathComponent(),
    withIntermediateDirectories: true
  )
  try pngData.write(to: outURL)
}

let cwd = FileManager.default.currentDirectoryPath
let trayDir = "\(cwd)/resources/tray"

try renderTrayIcon(outputPath: "\(trayDir)/trayTemplate.png", scale: 1, active: false)
try renderTrayIcon(outputPath: "\(trayDir)/trayTemplate@2x.png", scale: 2, active: false)
try renderTrayIcon(outputPath: "\(trayDir)/trayActive.png", scale: 1, active: true)
try renderTrayIcon(outputPath: "\(trayDir)/trayActive@2x.png", scale: 2, active: true)

print("✓ Rendered 4 Retina tray icons in resources/tray/")
