import Darwin
import Foundation
import Network

private let concurrentConnections = 48

/// The other addresses of the Wi-Fi subnet, at most those of its /24; nil without a private address.
func localSubnetHosts() -> [String]? {
  var first: UnsafeMutablePointer<ifaddrs>?
  guard getifaddrs(&first) == 0, let start = first else { return nil }
  defer { freeifaddrs(start) }
  for pointer in sequence(first: start, next: { $0.pointee.ifa_next }) {
    let interface = pointer.pointee
    guard let address = interface.ifa_addr, let netmask = interface.ifa_netmask,
      address.pointee.sa_family == sa_family_t(AF_INET),
      String(cString: interface.ifa_name).hasPrefix("en"),
      interface.ifa_flags & UInt32(IFF_UP) != 0
    else { continue }
    let own = ipv4(address)
    guard isPrivate(own) else { continue }
    let mask = ipv4(netmask) | 0xFFFF_FF00
    let network = own & mask
    let broadcast = network | ~mask
    guard broadcast > network + 1 else { continue }
    return (network + 1..<broadcast).filter { $0 != own }.map { host in
      [24, 16, 8, 0].map { String((host >> $0) & 255) }.joined(separator: ".")
    }
  }
  return nil
}

private func ipv4(_ address: UnsafeMutablePointer<sockaddr>) -> UInt32 {
  address.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { UInt32(bigEndian: $0.pointee.sin_addr.s_addr) }
}

private func isPrivate(_ address: UInt32) -> Bool {
  address >> 24 == 10 || address >> 20 == 0xAC1 || address >> 16 == 0xC0A8
}

/// Finds the hosts that accept a connection on a port. It only opens and closes: no byte is sent to any device.
/// Every method and every callback runs on `queue`.
final class SubnetScanner {
  private let port: Int
  private let connectTimeoutMs: Int
  private let queue: DispatchQueue
  private var pending: [String]
  private let hosts: [String]
  private var probes: [String: NetworkLink] = [:]
  private var found = Set<String>()
  private var completion: (([String]?) -> Void)?

  init(hosts: [String], port: Int, connectTimeoutMs: Int, queue: DispatchQueue) {
    self.hosts = hosts
    self.pending = hosts.reversed()
    self.port = port
    self.connectTimeoutMs = connectTimeoutMs
    self.queue = queue
  }

  /// Completes with the hosts found, or nil when access to the local network is denied.
  func start(timeoutMs: Int, completion: @escaping ([String]?) -> Void) {
    self.completion = completion
    guard let first = hosts.first, let gate = NetworkLink(host: first, port: port, queue: queue) else { return end([]) }
    // A first connection alone, so that the system alert is answered before the time of the search runs.
    gate.connect(timeoutMs: connectTimeoutMs) { [self] code in
      gate.close()
      if code == "LOCAL_NETWORK_DENIED" { return end(nil) }
      queue.asyncAfter(deadline: .now() + .milliseconds(timeoutMs)) { [self] in end(sortedFound()) }
      for _ in 0..<concurrentConnections { next() }
    }
  }

  private func next() {
    guard completion != nil else { return }
    guard let host = pending.popLast() else {
      if probes.isEmpty { end(sortedFound()) }
      return
    }
    guard let probe = NetworkLink(host: host, port: port, queue: queue) else { return next() }
    probes[host] = probe
    probe.connect(timeoutMs: connectTimeoutMs) { [self] code in
      if code == nil { found.insert(host) }
      probe.close()
      probes[host] = nil
      next()
    }
  }

  private func sortedFound() -> [String] {
    hosts.filter { found.contains($0) }
  }

  private func end(_ result: [String]?) {
    guard let completion else { return }
    self.completion = nil
    let open = probes.values
    probes = [:]
    open.forEach { $0.close() }
    completion(result)
  }
}
