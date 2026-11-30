import AppKit
import CoreGraphics
import Foundation
import Vision

struct TextLine: Encodable {
    let text: String
    let x: CGFloat
    let y: CGFloat
    let height: CGFloat
    let width: CGFloat
}

struct Window: Encodable {
    let id: Int
    let x: CGFloat
    let y: CGFloat
    let width: CGFloat
    let height: CGFloat
}

struct Browser: Encodable {
    let window: Window?
    let foreground: Int32?
}

let browserIDs: Set<String> = [
    "com.apple.Safari", "com.apple.SafariTechnologyPreview", "com.google.Chrome",
    "com.google.Chrome.beta", "com.google.Chrome.canary", "org.chromium.Chromium",
    "com.microsoft.edgemac", "com.microsoft.edgemac.Beta", "com.brave.Browser",
    "org.mozilla.firefox", "org.mozilla.firefoxdeveloperedition", "com.operasoftware.Opera",
    "company.thebrowser.Browser", "company.thebrowser.dia", "com.vivaldi.Vivaldi", "app.zen-browser.zen"
]

func browserWindow(owner: Int32) -> Browser {
    let foreground = NSWorkspace.shared.frontmostApplication
    let apps = NSWorkspace.shared.runningApplications
    let browserPIDs = Set(apps.filter { browserIDs.contains($0.bundleIdentifier ?? "") }.map(\.processIdentifier))
    guard let pid = foreground?.processIdentifier, browserPIDs.contains(pid) || pid == owner else {
        return Browser(window: nil, foreground: foreground?.processIdentifier)
    }
    let entries = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
        as? [[String: Any]] ?? []
    for entry in entries {
        guard let windowPID = entry[kCGWindowOwnerPID as String] as? Int32,
              browserPIDs.contains(windowPID), pid == owner || pid == windowPID,
              entry[kCGWindowLayer as String] as? Int == 0,
              let identifier = entry[kCGWindowNumber as String] as? Int,
              let bounds = entry[kCGWindowBounds as String] as? [String: CGFloat],
              let x = bounds["X"], let y = bounds["Y"], let width = bounds["Width"], let height = bounds["Height"],
              width >= 320, height >= 240 else { continue }
        return Browser(window: Window(id: identifier, x: x, y: y, width: width, height: height), foreground: pid)
    }
    return Browser(window: nil, foreground: pid)
}

func recognize(_ image: Data) throws -> [TextLine] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = false
    let supported = try request.supportedRecognitionLanguages()
    request.recognitionLanguages = ["zh-Hans", "en-US", "zh-Hant"].filter { supported.contains($0) }
    try VNImageRequestHandler(data: image).perform([request])
    return (request.results ?? []).compactMap { observation in
        guard let text = observation.topCandidates(1).first?.string else { return nil }
        let box = observation.boundingBox
        return TextLine(text: text, x: box.minX, y: 1 - box.midY, height: box.height, width: box.width)
    }
}

do {
    let encoder = JSONEncoder()
    let command = CommandLine.arguments.dropFirst()
    if command.first == "browser", let pid = command.dropFirst().first.flatMap(Int32.init) {
        FileHandle.standardOutput.write(try encoder.encode(browserWindow(owner: pid)))
    } else if command.first == "ocr" {
        FileHandle.standardOutput.write(try encoder.encode(recognize(FileHandle.standardInput.readDataToEndOfFile())))
    } else {
        exit(64)
    }
} catch {
    FileHandle.standardError.write(Data("Vision could not read the image.\n".utf8))
    exit(1)
}
