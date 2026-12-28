import ExpoModulesCore
import Foundation

struct NetworkScanRecord: Record {
  @Field var port: Int = 0
  @Field var skipHosts: [String] = []
  @Field var connectTimeoutMs: Int = 0
  @Field var timeoutMs: Int = 0
}

struct BluetoothScanRecord: Record {
  @Field var durationMs: Int = 0
}

struct TargetRecord: Record {
  @Field var kind: String = ""
  @Field var host: String = ""
  @Field var port: Int = 0
  @Field var address: String = ""
}

private func ok() -> [String: Any] { ["status": "ok"] }
private func ok(_ data: Any) -> [String: Any] { ["status": "ok", "data": data] }
private func failure(_ code: String) -> [String: Any] { ["status": "error", "code": code] }
private func writeFailure(started: Bool) -> [String: Any] {
  ["status": "error", "code": "CONNECTION_LOST", "started": started]
}

/// Moves bytes to a printer. Every reply follows `modules/printer-link/index.ts`; nothing is logged.
/// iPhone has no classic Bluetooth for apps, so only the network is offered.
public class PrinterLinkModule: Module {
  private let queue = DispatchQueue(label: "expo.modules.printerlink")
  private var links: [String: NetworkLink] = [:]

  public func definition() -> ModuleDefinition {
    Name("PrinterLink")

    AsyncFunction("scanNetwork") { (input: NetworkScanRecord, promise: Promise) in
      self.scanNetwork(input, promise)
    }.runOnQueue(queue)

    AsyncFunction("scanBluetooth") { (_: BluetoothScanRecord, promise: Promise) in
      promise.resolve(failure("UNAVAILABLE"))
    }.runOnQueue(queue)

    AsyncFunction("open") { (id: String, target: TargetRecord, timeoutMs: Int, promise: Promise) in
      self.open(id, target, timeoutMs, promise)
    }.runOnQueue(queue)

    AsyncFunction("exchange") { (id: String, bytes: Data, replyTimeoutMs: Int, promise: Promise) in
      guard let link = self.links[id] else { return promise.resolve(failure("CONNECTION_LOST")) }
      link.exchange(bytes, timeoutMs: replyTimeoutMs) { reply in
        promise.resolve(reply.map { ok($0) } ?? failure("CONNECTION_LOST"))
      }
    }.runOnQueue(queue)

    AsyncFunction("write") { (id: String, bytes: Data, timeoutMs: Int, promise: Promise) in
      guard let link = self.links[id] else { return promise.resolve(writeFailure(started: false)) }
      link.write(bytes, timeoutMs: timeoutMs) { failedStarted in
        promise.resolve(failedStarted.map { writeFailure(started: $0) } ?? ok())
      }
    }.runOnQueue(queue)

    AsyncFunction("finish") { (id: String, timeoutMs: Int, promise: Promise) in
      guard let link = self.links[id] else { return promise.resolve(failure("CONNECTION_LOST")) }
      link.finish(timeoutMs: timeoutMs) { delivered in
        promise.resolve(delivered.map { ok(["delivered": $0]) } ?? failure("CONNECTION_LOST"))
      }
    }.runOnQueue(queue)

    AsyncFunction("close") { (id: String, promise: Promise) in
      self.links.removeValue(forKey: id)?.close()
      promise.resolve(ok())
    }.runOnQueue(queue)

    OnDestroy {
      self.queue.async {
        self.links.values.forEach { $0.close() }
        self.links = [:]
      }
    }
  }

  /// The link is stored before connecting, so that `close` cancels an `open` in progress.
  private func open(_ id: String, _ target: TargetRecord, _ timeoutMs: Int, _ promise: Promise) {
    links.removeValue(forKey: id)?.close()
    guard target.kind == "network", let link = NetworkLink(host: target.host, port: target.port, queue: queue) else {
      return promise.resolve(failure("CONNECT_FAILED"))
    }
    links[id] = link
    link.connect(timeoutMs: timeoutMs) { code in
      if code == nil && self.links[id] === link { return promise.resolve(ok()) }
      if self.links[id] === link { self.links[id] = nil }
      link.close()
      promise.resolve(failure(code ?? "CONNECT_FAILED"))
    }
  }

  private func scanNetwork(_ input: NetworkScanRecord, _ promise: Promise) {
    guard let subnet = localSubnetHosts() else { return promise.resolve(failure("NO_LOCAL_NETWORK")) }
    let skipped = Set(input.skipHosts)
    let scanner = SubnetScanner(
      hosts: subnet.filter { !skipped.contains($0) }, port: input.port,
      connectTimeoutMs: input.connectTimeoutMs, queue: queue)
    scanner.start(timeoutMs: input.timeoutMs) { hosts in
      promise.resolve(hosts.map { ok($0.map { ["host": $0] }) } ?? failure("LOCAL_NETWORK_DENIED"))
    }
  }
}
