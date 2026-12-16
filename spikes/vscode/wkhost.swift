// Real WKWebView host, the engine Tauri uses on macOS. Serves a host page from `tauri://localhost`
// (Tauri's macOS origin) that iframes VS Code, then snapshots the window.
// Usage: swift spikes/vscode/wkhost.swift <iframe-url> <out.png> [seconds=12]
import AppKit
import WebKit

let args = CommandLine.arguments
let iframeURL = args[1], outPath = args[2], seconds = Double(args.count > 3 ? args[3] : "12")!

let hostHTML = """
<!doctype html><html><body style="margin:0;display:flex;height:100vh;font:14px system-ui;background:#111;color:#ddd">
<iframe src="\(iframeURL)" style="flex:1;border:0"></iframe>
<aside style="width:340px;padding:12px;border-left:1px solid #333"><b>Chat (tauri://localhost host)</b></aside></body></html>
"""

final class Scheme: NSObject, WKURLSchemeHandler {
  func webView(_ w: WKWebView, start task: WKURLSchemeTask) {
    let data = hostHTML.data(using: .utf8)!
    task.didReceive(HTTPURLResponse(url: task.request.url!, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "text/html"])!)
    task.didReceive(data)
    task.didFinish()
  }
  func webView(_ w: WKWebView, stop task: WKURLSchemeTask) {}
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let config = WKWebViewConfiguration()
config.setURLSchemeHandler(Scheme(), forURLScheme: "tauri")
let frame = NSRect(x: 0, y: 0, width: 1600, height: 1000)
let web = WKWebView(frame: frame, configuration: config)
let window = NSWindow(contentRect: frame, styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
window.title = "AIDE WKWebView spike"
window.contentView = web
window.makeKeyAndOrderFront(nil)
app.activate(ignoringOtherApps: true)
web.load(URLRequest(url: URL(string: "tauri://localhost/")!))

DispatchQueue.main.asyncAfter(deadline: .now() + seconds) {
  web.takeSnapshot(with: nil) { image, error in
    guard let image, let tiff = image.tiffRepresentation, let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) else {
      print("snapshot failed: \(String(describing: error))"); exit(1)
    }
    try! png.write(to: URL(fileURLWithPath: outPath))
    print("wrote \(outPath)")
    exit(0)
  }
}
app.run()
