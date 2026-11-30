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

struct Click: Encodable {
    let x: CGFloat
    let y: CGFloat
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

func watchClicks() {
    let application = NSApplication.shared
    application.setActivationPolicy(.prohibited)
    let encoder = JSONEncoder()
    var down: CGPoint?
    guard let monitor = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .leftMouseUp], handler: { event in
        guard let point = event.cgEvent?.location else { return }
        if event.type == .leftMouseDown {
            down = point
            return
        }
        defer { down = nil }
        guard let origin = down, hypot(point.x - origin.x, point.y - origin.y) <= 8,
              let data = try? encoder.encode(Click(x: point.x, y: point.y)) else { return }
        FileHandle.standardOutput.write(data + Data([0x0a]))
    }) else { exit(1) }
    FileHandle.standardInput.readabilityHandler = { input in
        if input.availableData.isEmpty {
            DispatchQueue.main.async {
                NSEvent.removeMonitor(monitor)
                exit(0)
            }
        }
    }
    FileHandle.standardOutput.write(Data("{\"ready\":true}\n".utf8))
    application.run()
}

do {
    let encoder = JSONEncoder()
    let command = CommandLine.arguments.dropFirst()
    if command.first == "ocr" {
        FileHandle.standardOutput.write(try encoder.encode(recognize(FileHandle.standardInput.readDataToEndOfFile())))
    } else if command.first == "watch-clicks" {
        watchClicks()
    } else {
        exit(64)
    }
} catch {
    FileHandle.standardError.write(Data("Vision could not read the image.\n".utf8))
    exit(1)
}
