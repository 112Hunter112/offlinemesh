import UIKit
import WebKit
import CoreBluetooth

@main
final class MeshApp: UIResponder, UIApplicationDelegate {
    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let root = UIViewController()
        let web = WKWebView(frame: .zero)
        let radio = MeshRadio(web)
        web.configuration.userContentController.add(radio, name: "mesh")
        web.navigationDelegate = radio
        web.allowsBackForwardNavigationGestures = true
        web.scrollView.contentInsetAdjustmentBehavior = .never
        root.view = web
        let window = UIWindow(frame: UIScreen.main.bounds)
        window.rootViewController = root
        self.window = window
        window.makeKeyAndVisible()
        let page = Bundle.main.url(forResource: "mesh", withExtension: "html")!
        web.loadFileURL(page, allowingReadAccessTo: page)
        return true
    }
}

// WebKit owns the signed one-link protocol. The main run loop owns the BLE channel.
final class MeshRadio: NSObject, WKScriptMessageHandler, WKNavigationDelegate, CBCentralManagerDelegate, CBPeripheralDelegate, StreamDelegate {
    private weak var web: WKWebView?
    private lazy var central = CBCentralManager(delegate: self, queue: .main)
    private let service = CBUUID(string: "6d657368-6e65-7400-8000-00805f9b34fb")
    private var session: Int?
    private var peer: CBPeripheral?
    private var psm: CBL2CAPPSM = 0
    private var channel: CBL2CAPChannel?
    private var pending = Data()

    init(_ web: WKWebView) { self.web = web; super.init() }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let allowed = Bundle.main.url(forResource: "mesh", withExtension: "html")
        decisionHandler(action.request.url == allowed && action.targetFrame?.isMainFrame == true ? .allow : .cancel)
    }

    private func emit(_ type: String, _ data: String = "") {
        guard let id = session else { return }
        web?.callAsyncJavaScript("window.meshRadio(id, type, data)",
            arguments: ["id": id, "type": type, "data": data], in: nil, in: .page, completionHandler: nil)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.isFileURL == true,
              let body = message.body as? [String: Any], let id = body["id"] as? Int,
              let type = body["type"] as? String else { return }
        if type == "scan" {
            reset()
            session = id
            scan()
            return
        }
        guard id == session else { return }
        if type == "close" { reset(); return }
        guard type == "write", channel != nil, let encoded = body["data"] as? String,
              encoded.count <= 80008, let bytes = Data(base64Encoded: encoded),
              (5...60004).contains(bytes.count), pending.count + bytes.count <= 512 * 1024 else {
            reset(); return
        }
        pending.append(bytes)
        drain()
    }

    private func reset() {
        emit("close")
        session = nil
        if central.isScanning { central.stopScan() }
        if let link = channel {
            let streams: [Stream?] = [link.inputStream, link.outputStream]
            for stream in streams.compactMap({ $0 }) {
                stream.delegate = nil
                stream.close()
                stream.remove(from: .main, forMode: .common)
            }
        }
        channel = nil
        pending = Data()
        if let p = peer {
            peer = nil
            p.delegate = nil
            if central.state == .poweredOn { central.cancelPeripheralConnection(p) }
        }
    }

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        if central.state != .poweredOn && peer != nil { reset() }
        scan()
    }

    private func scan() {
        guard session != nil, peer == nil else { return }
        guard central.state == .poweredOn else {
            emit("status", "Enable Bluetooth and allow OfflineMesh to use it in Settings.")
            return
        }
        emit("status", "Looking for a nearby Android device?")
        if !central.isScanning { central.scanForPeripherals(withServices: [service]) }
    }

    func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral,
                        advertisementData: [String: Any], rssi RSSI: NSNumber) {
        guard session != nil, peer == nil,
              let services = advertisementData[CBAdvertisementDataServiceDataKey] as? [CBUUID: Data],
              let bytes = services[service], bytes.count == 6 else { return }
        let port = UInt16(bytes[4]) << 8 | UInt16(bytes[5])
        guard port != 0 else { return }
        central.stopScan()
        peer = peripheral
        psm = port
        peripheral.delegate = self
        emit("status", "Connecting over Bluetooth?")
        central.connect(peripheral)
    }

    func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        if peripheral === peer { peripheral.openL2CAPChannel(psm) }
    }
    func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
        if peripheral === peer { reset() }
    }
    func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
        if peripheral === peer { reset() }
    }

    func peripheral(_ peripheral: CBPeripheral, didOpen link: CBL2CAPChannel?, error: Error?) {
        guard peripheral === peer else { return }
        guard error == nil, let link else { reset(); return }
        let input: InputStream? = link.inputStream
        let output: OutputStream? = link.outputStream
        guard let input, let output else { reset(); return }
        channel = link
        let streams: [Stream] = [input, output]
        for s in streams {
            s.delegate = self
            s.schedule(in: .main, forMode: .common)
            s.open()
        }
        emit("open")
    }

    func stream(_ stream: Stream, handle event: Stream.Event) {
        guard let link = channel, stream === link.inputStream || stream === link.outputStream else { return }
        switch event {
        case .hasSpaceAvailable: drain()
        case .hasBytesAvailable:
            var buf = [UInt8](repeating: 0, count: 8192)
            guard let input = stream as? InputStream else { return }
            let n = input.read(&buf, maxLength: 8192)
            guard n > 0 else { reset(); return }
            emit("read", Data(buf.prefix(n)).base64EncodedString())
        case .errorOccurred, .endEncountered: reset()
        default: break
        }
    }

    private func drain() {
        guard let out = channel?.outputStream else { return }
        while !pending.isEmpty && out.hasSpaceAvailable {
            let n = pending.withUnsafeBytes { (buf: UnsafeRawBufferPointer) in
                out.write(buf.bindMemory(to: UInt8.self).baseAddress!, maxLength: buf.count)
            }
            if n < 0 { reset(); return }
            if n == 0 { return }
            pending.removeFirst(n)
        }
    }
}
