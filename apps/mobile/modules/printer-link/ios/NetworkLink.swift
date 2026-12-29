import Foundation
import Network

/// How long the seller has to answer the system alert of the local network.
private let permissionWaitMs = 20_000
/// How long data may stay unacknowledged before the connection is dropped, in seconds.
private let dropTimeSeconds = 5
/// How long a closed connection is watched for a late error before it counts as delivered.
private let settleMs = 500
private let replyGapMs = 50
private let maxReplyBytes = 4_096

/// One connection with a printer. Every method and every callback runs on `queue`.
final class NetworkLink {
  private let connection: NWConnection
  private let queue: DispatchQueue
  private var received = Data()
  private var ready = false
  private var refused = false
  private var denied = false
  private var peerClosed = false
  private var lost = false
  private var waiter: (() -> Void)?

  init?(host: String, port: Int, queue: DispatchQueue) {
    guard let number = UInt16(exactly: port), let endpointPort = NWEndpoint.Port(rawValue: number) else { return nil }
    let tcp = NWProtocolTCP.Options()
    tcp.noDelay = true
    tcp.connectionDropTime = dropTimeSeconds
    let parameters = NWParameters(tls: nil, tcp: tcp)
    parameters.prohibitedInterfaceTypes = [.cellular]
    connection = NWConnection(host: NWEndpoint.Host(host), port: endpointPort, using: parameters)
    self.queue = queue
  }

  /// Completes with nil when connected, or with the error code.
  func connect(timeoutMs: Int, completion: @escaping (String?) -> Void) {
    connection.stateUpdateHandler = { [weak self] state in self?.update(state) }
    connection.start(queue: queue)
    let settled = { [self] in ready || refused || lost }
    let done = { [self] in
      if ready && !lost {
        read()
        completion(nil)
      } else {
        completion(denied ? "LOCAL_NETWORK_DENIED" : "CONNECT_FAILED")
      }
    }
    wait(timeoutMs, until: { [self] in settled() || denied }) { [self] in
      // The alert is on screen, or access was refused before: give the seller time to answer.
      if denied && !lost { wait(permissionWaitMs, until: settled, then: done) } else { done() }
    }
  }

  /// Completes with the reply, empty when the printer stayed silent, or nil when the connection is lost.
  func exchange(_ bytes: Data, timeoutMs: Int, completion: @escaping (Data?) -> Void) {
    guard ready, !lost else { return completion(nil) }
    received.removeAll()
    send(bytes)
    wait(timeoutMs, until: { [self] in !received.isEmpty || lost || peerClosed }) { [self] in
      if !received.isEmpty {
        // Time for the rest of a longer reply.
        queue.asyncAfter(deadline: .now() + .milliseconds(replyGapMs)) { [self] in completion(received) }
      } else {
        completion(lost || peerClosed ? nil : Data())
      }
    }
  }

  /// Completes with nil when written, or with whether the bytes were handed to the system.
  func write(_ bytes: Data, timeoutMs: Int, completion: @escaping (_ failedStarted: Bool?) -> Void) {
    guard ready, !lost else { return completion(false) }
    var processed = false
    send(bytes) { processed = true }
    wait(timeoutMs, until: { [self] in processed || lost }) { [self] in
      if processed && !lost { return completion(nil) }
      abort()
      completion(true)
    }
  }

  /// Completes with whether the printer is known to have received everything, or nil when the connection is lost.
  /// The only evidence here is the printer closing its side after ours: what the system reports about
  /// unacknowledged bytes is not documented, so a printer that stays connected is never "delivered".
  func finish(timeoutMs: Int, completion: @escaping (Bool?) -> Void) {
    guard ready, !lost else { return completion(nil) }
    // It closed before our end of the sending: that says nothing about the last bytes.
    guard !peerClosed else { return completion(false) }
    connection.send(content: nil, contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { [self] error in
      if error != nil {
        lost = true
        changed()
      }
    })
    wait(timeoutMs, until: { [self] in lost || peerClosed }) { [self] in
      if lost { return completion(nil) }
      guard peerClosed else { return completion(false) }
      queue.asyncAfter(deadline: .now() + .milliseconds(settleMs)) { [self] in completion(lost ? nil : true) }
    }
  }

  func close() {
    lost = true
    connection.cancel()
    changed()
  }

  /// Closes dropping what is still queued, so that a label reported as lost does not print later.
  private func abort() {
    lost = true
    connection.forceCancel()
    changed()
  }

  private func send(_ bytes: Data, processed: (() -> Void)? = nil) {
    connection.send(content: bytes, completion: .contentProcessed { [self] error in
      if error != nil { lost = true } else { processed?() }
      changed()
    })
  }

  private func read() {
    connection.receive(minimumIncompleteLength: 1, maximumLength: maxReplyBytes) { [weak self] data, _, isComplete, error in
      guard let self else { return }
      if let data, self.received.count < maxReplyBytes { self.received.append(data) }
      if error != nil {
        self.lost = true
      } else if isComplete {
        self.peerClosed = true
      } else {
        self.read()
      }
      self.changed()
    }
  }

  private func update(_ state: NWConnection.State) {
    switch state {
    case .ready:
      ready = true
      denied = false
    case .preparing:
      denied = false
    case .waiting:
      denied = connection.currentPath?.unsatisfiedReason == .localNetworkDenied
      // Nothing listens, or no network: a connection already made is left to the drop time.
      if !denied && !ready { refused = true }
    case .failed, .cancelled:
      lost = true
    default:
      break
    }
    changed()
  }

  /// Runs `completion` once, when `condition` holds or after `timeoutMs`. One wait at a time.
  private func wait(_ timeoutMs: Int, until condition: @escaping () -> Bool, then completion: @escaping () -> Void) {
    let limit = DispatchWorkItem { [self] in
      waiter = nil
      completion()
    }
    waiter = { [self] in
      guard condition() else { return }
      limit.cancel()
      waiter = nil
      completion()
    }
    queue.asyncAfter(deadline: .now() + .milliseconds(timeoutMs), execute: limit)
    changed()
  }

  private func changed() {
    waiter?()
  }
}
