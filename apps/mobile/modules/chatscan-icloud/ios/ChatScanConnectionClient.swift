import Foundation
import Security
import CryptoKit

struct ChatScanPairing {
  let endpoint: URL
  let fingerprint: String
  let token: String
  init(_ raw: String) throws {
    guard raw.utf8.count <= 4096, let uri = URLComponents(string: raw), uri.scheme == "chatscan", uri.host == "pair", uri.fragment == nil, uri.user == nil, uri.password == nil, uri.port == nil, uri.path.isEmpty else { throw URLError(.badURL) }
    let items = uri.queryItems ?? []
    guard items.count == 3, Set(items.map(\.name)) == Set(["endpoint", "fingerprint", "token"]), let address = items.first(where: { $0.name == "endpoint" })?.value, let endpoint = URL(string: address), endpoint.scheme == "https", let host = endpoint.host, Self.local(host), endpoint.user == nil, endpoint.password == nil, endpoint.query == nil, endpoint.fragment == nil, endpoint.path.isEmpty || endpoint.path == "/", let fingerprint = items.first(where: { $0.name == "fingerprint" })?.value, fingerprint.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil, let token = items.first(where: { $0.name == "token" })?.value, token.range(of: "^[A-Za-z0-9_-]{43}$", options: .regularExpression) != nil else { throw URLError(.badURL) }
    self.endpoint = endpoint; self.fingerprint = fingerprint; self.token = token
  }
  static func local(_ host: String) -> Bool {
    let parts = host.split(separator: ".").compactMap { Int($0) }
    return parts.count == 4 && parts.allSatisfy { (0...255).contains($0) } && (parts[0] == 10 || parts[0] == 127 || parts[0] == 100 && (64...127).contains(parts[1]) || parts[0] == 192 && parts[1] == 168 || parts[0] == 172 && (16...31).contains(parts[1]) || parts[0] == 169 && parts[1] == 254)
  }
}

final class ChatScanPinnedSession: NSObject, URLSessionDelegate, URLSessionTaskDelegate, URLSessionDataDelegate {
  private struct Pending { var data = Data(); var response: URLResponse?; let completion: (Data?, URLResponse?, Error?) -> Void }
  private let lock = NSLock()
  private var pending: [Int: Pending] = [:]
  func send(_ request: URLRequest, using session: URLSession, completion: @escaping (Data?, URLResponse?, Error?) -> Void) {
    let task = session.dataTask(with: request)
    lock.lock(); pending[task.taskIdentifier] = Pending(completion: completion); lock.unlock()
    task.resume()
  }
  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
    guard response.expectedContentLength <= 12 * 1024 * 1024 else { completionHandler(.cancel); return }
    lock.lock(); pending[dataTask.taskIdentifier]?.response = response; lock.unlock()
    completionHandler(.allow)
  }
  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    lock.lock()
    guard var item = pending[dataTask.taskIdentifier] else { lock.unlock(); dataTask.cancel(); return }
    guard item.data.count + data.count <= 12 * 1024 * 1024 else { lock.unlock(); dataTask.cancel(); return }
    item.data.append(data); pending[dataTask.taskIdentifier] = item; lock.unlock()
  }
  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    lock.lock(); let item = pending.removeValue(forKey: task.taskIdentifier); lock.unlock()
    item?.completion(item?.data, item?.response, error)
  }
  let pairing: ChatScanPairing
  init(_ pairing: ChatScanPairing) { self.pairing = pairing }
  func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge, completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
    guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust, challenge.protectionSpace.host == pairing.endpoint.host, let trust = challenge.protectionSpace.serverTrust, let certificate = (SecTrustCopyCertificateChain(trust) as? [SecCertificate])?.first, ChatScanConnectionFiles.hash(SecCertificateCopyData(certificate) as Data) == pairing.fingerprint else { completionHandler(.cancelAuthenticationChallenge, nil); return }
    guard SecTrustSetPolicies(trust, SecPolicyCreateSSL(true, pairing.endpoint.host! as CFString)) == errSecSuccess,
      SecTrustSetAnchorCertificates(trust, [certificate] as CFArray) == errSecSuccess,
      SecTrustSetAnchorCertificatesOnly(trust, true) == errSecSuccess,
      SecTrustEvaluateWithError(trust, nil) else { completionHandler(.cancelAuthenticationChallenge, nil); return }
    completionHandler(.useCredential, URLCredential(trust: trust))
  }
  func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
}

/// Network and file work run away from the camera/UI thread. One request and file operation at a time.
final class ChatScanConnectionClient {
  private let queue = DispatchQueue(label: "app.chatscan.connection")
  private var generation = 0
  private var pairing: ChatScanPairing?
  private var files: ChatScanConnectionFiles?
  private var session: URLSession?
  private var pinDelegate: ChatScanPinnedSession?
  private var token: String?
  private var active = true
  private var failures = 0
  private var state: [String: String] = ["state": "disconnected", "message": "Not connected"]

  func status(_ callback: @escaping ([String: String]) -> Void) { queue.async { callback(self.state) } }
  func connect(_ uri: String, project: String, projectName: String, library: String, root: URL, completion: @escaping (Error?) -> Void) {
    queue.async {
      do {
        guard self.active else { throw URLError(.cancelled) }
        let pairing = try ChatScanPairing(uri)
        let files = try ChatScanConnectionFiles(root: root, project: project, library: library)
        self.generation += 1; self.session?.invalidateAndCancel(); self.token = nil
        self.pairing = pairing; self.files = files; self.failures = 0
        self.configureSession(pairing)
        self.update("connecting", "Connecting to your computer…")
        let generation = self.generation
        self.post("pair", bearer: pairing.token, body: ["protocol": 1, "deviceName": "ChatScan iPhone", "project": ["id": project, "name": projectName], "libraryId": library]) { result in
          guard generation == self.generation else { completion(URLError(.cancelled)); return }
          switch result {
          case .success(let response):
            guard let token = response["sessionToken"] as? String, token.range(of: "^[A-Za-z0-9_-]{43}$", options: .regularExpression) != nil else { self.update("error", "Invalid computer response"); completion(URLError(.badServerResponse)); return }
            self.token = token; self.update("connected", "Connected over Wi-Fi"); completion(nil); self.poll(generation)
          case .failure(let error): self.update("error", "Could not pair. Check Wi-Fi and generate a fresh QR code."); completion(error)
          }
        }
      } catch { self.update("error", "This is not a valid ChatScan pairing code."); completion(error) }
    }
  }
  private func configureSession(_ pairing: ChatScanPairing) {
    let delegate = ChatScanPinnedSession(pairing); pinDelegate = delegate
    let config = URLSessionConfiguration.ephemeral
    config.timeoutIntervalForRequest = 30; config.timeoutIntervalForResource = 35
    config.httpMaximumConnectionsPerHost = 2; config.urlCache = nil
    config.httpCookieStorage = nil; config.urlCredentialStorage = nil
    session = URLSession(configuration: config, delegate: delegate, delegateQueue: nil)
  }
  private func update(_ value: String, _ message: String) { state = ["state": value, "message": message, "projectId": files?.project ?? "", "host": pairing?.endpoint.host ?? ""] }
  func setActive(_ value: Bool) {
    queue.async {
      guard self.active != value else { return }; self.active = value; self.generation += 1
      self.session?.invalidateAndCancel(); self.session = nil
      guard self.token != nil, let pairing = self.pairing else { return }
      if value { self.configureSession(pairing); self.update("connecting", "Reconnecting…"); self.poll(self.generation) }
      else { self.update("paused", "Paused while ChatScan is in the background") }
    }
  }
  func disconnect() {
    queue.async {
      if let token = self.token { self.post("disconnect", bearer: token, body: [:]) { _ in } }
      self.generation += 1; self.token = nil; self.files = nil; self.pairing = nil
      self.session?.finishTasksAndInvalidate(); self.session = nil; self.pinDelegate = nil
      self.update("disconnected", "Disconnected")
    }
  }
  private func poll(_ generation: Int) {
    guard generation == self.generation, active, let token else { return }
    post("poll", bearer: token, body: [:]) { result in
      guard generation == self.generation, self.active else { return }
      switch result {
      case .failure:
        self.failures += 1
        if self.failures >= 6 { self.update("error", "Connection expired or unavailable. Pair again to continue."); return }
        self.update("retrying", "Waiting for your computer…")
        self.queue.asyncAfter(deadline: .now() + Double(min(15, 1 << self.failures))) { self.poll(generation) }
      case .success(let response):
        self.failures = 0; self.update("connected", "Connected over Wi-Fi")
        guard let command = response["command"] as? [String: Any] else { self.poll(generation); return }
        guard let id = command["id"] as? String, id.utf8.count <= 128 else { self.update("error", "Invalid computer command"); return }
        let body: [String: Any]
        do { guard let files = self.files else { return }; body = ["id": id, "ok": true, "data": try files.execute(command)] }
        catch { body = ["id": id, "ok": false, "error": ["code": ChatScanConnectionFiles.errorCode(error), "message": "The requested file operation was refused, the file is unavailable, or the file changed."]] }
        self.post("result", bearer: token, body: body) { _ in guard generation == self.generation else { return }; self.poll(generation) }
      }
    }
  }
  private func post(_ route: String, bearer: String, body: [String: Any], completion: @escaping (Result<[String: Any], Error>) -> Void) {
    guard let pairing, let session, let pinDelegate else { completion(.failure(URLError(.cancelled))); return }
    do {
      let payload = try JSONSerialization.data(withJSONObject: body)
      guard payload.count <= 36 * 1024 * 1024 else { throw URLError(.dataLengthExceedsMaximum) }
      var request = URLRequest(url: pairing.endpoint.appendingPathComponent("v1/" + route))
      request.httpMethod = "POST"; request.httpBody = payload
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.setValue("Bearer " + bearer, forHTTPHeaderField: "Authorization")
      pinDelegate.send(request, using: session) { data, response, error in
        self.queue.async {
          do {
            if let error { throw error }
            guard let http = response as? HTTPURLResponse, http.statusCode == 200, let data, data.count <= 12 * 1024 * 1024, let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw URLError(.badServerResponse) }
            completion(.success(json))
          } catch { completion(.failure(error)) }
        }
      }
    } catch { completion(.failure(error)) }
  }
}
