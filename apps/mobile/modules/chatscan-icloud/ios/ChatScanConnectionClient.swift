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
  init(endpoint: URL, fingerprint: String) {
    self.endpoint = endpoint; self.fingerprint = fingerprint; self.token = ""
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

/// Never store the QR secret or session token. A fresh local pointer prevents
/// reusing a surviving Keychain item after app removal or an offline Forget.
private struct ComputerGrant: Codable {
  let endpoint: URL
  let fingerprint, credential, project, name, library: String
  static let pointer = "ChatScan.trustedComputer"
  static let pauseKey = "ChatScan.pauseSharing"
  static func query(_ id: String) -> [String: Any] {
    [kSecClass as String: kSecClassGenericPassword,
     kSecAttrService as String: "app.chatscan.ios.connection",
     kSecAttrAccount as String: id]
  }
  static func clear() {
    let defaults = UserDefaults.standard
    if let id = defaults.string(forKey: pointer) {
      defaults.removeObject(forKey: pointer)
      SecItemDelete(query(id) as CFDictionary)
    }
    defaults.removeObject(forKey: pauseKey)
  }
  static func load() throws -> ComputerGrant? {
    guard let id = UserDefaults.standard.string(forKey: pointer) else { return nil }
    var request = query(id)
    request[kSecReturnData as String] = true
    var result: CFTypeRef?
    guard SecItemCopyMatching(request as CFDictionary, &result) == errSecSuccess, let data = result as? Data else {
      throw URLError(.userAuthenticationRequired)
    }
    return try JSONDecoder().decode(Self.self, from: data)
  }
  func store() -> Bool {
    let id = UUID().uuidString
    var item = Self.query(id)
    guard let data = try? JSONEncoder().encode(self) else { return false }
    item[kSecValueData as String] = data
    item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { return false }
    UserDefaults.standard.set(id, forKey: Self.pointer)
    return true
  }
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
  private var grant: ComputerGrant?
  private var projectName = ""
  private var paused = false
  private var restored = false
  private var failures = 0
  private var state: [String: String] = ["state": "disconnected", "message": "Not connected"]

  func status(_ callback: @escaping ([String: String]) -> Void) { queue.async { callback(self.state) } }
  private func payload() -> [String: Any] {
    ["protocol": 1, "deviceName": "ChatScan iPhone", "remember": true,
     "project": ["id": files?.project ?? "", "name": projectName], "libraryId": files?.library ?? ""]
  }
  private func validToken(_ value: Any?) -> String? {
    guard let text = value as? String, text.utf8.count == 43,
      text.range(of: "^[A-Za-z0-9_-]{43}$", options: .regularExpression) != nil else { return nil }
    return text
  }
  func connect(_ uri: String, project: String, projectName: String, library: String, root: URL, completion: @escaping (Error?) -> Void) {
    queue.async {
      do {
        guard self.active else { throw URLError(.cancelled) }
        let code = try ChatScanPairing(uri)
        let files = try ChatScanConnectionFiles(root: root, project: project, library: library)
        self.stop(forget: true)
        self.restored = true
        let pairing = ChatScanPairing(endpoint: code.endpoint, fingerprint: code.fingerprint)
        self.pairing = pairing; self.files = files; self.projectName = projectName; self.failures = 0
        self.configureSession(pairing)
        self.update("connecting", "Connecting to your computer…")
        let generation = self.generation
        self.post("pair", bearer: code.token, body: self.payload()) { result in
          guard generation == self.generation else { completion(URLError(.cancelled)); return }
          do {
            let response = try result.get()
            guard let token = self.validToken(response["sessionToken"]) else { throw URLError(.badServerResponse) }
            if let credential = self.validToken(response["trustToken"]) {
              let grant = ComputerGrant(endpoint: pairing.endpoint, fingerprint: pairing.fingerprint, credential: credential, project: project, name: projectName, library: library)
              if grant.store() { self.grant = grant }
            }
            self.token = token; self.connected(); completion(nil); self.poll(generation)
          } catch {
            self.stop(forget: true)
            self.update("error", "Could not pair. Check Wi-Fi and generate a fresh QR code."); completion(error)
          }
        }
      } catch { completion(error) }
    }
  }
  private func connected() {
    failures = 0
    update("connected", grant == nil ? "Connected for this session only. Pair again after restarting." : "Connected over Wi-Fi")
  }
  private func restore(root: URL) {
    do {
      guard let saved = try ComputerGrant.load() else { restored = true; return }
      let files = try ChatScanConnectionFiles(root: root, project: saved.project, library: saved.library)
      // Never send a stale project's name or grant after library replacement.
      _ = try files.index()
      self.files = files; projectName = saved.name; grant = saved
      pairing = ChatScanPairing(endpoint: saved.endpoint, fingerprint: saved.fingerprint)
      paused = UserDefaults.standard.bool(forKey: ComputerGrant.pauseKey)
      restored = true
      if paused { update("paused", "Sharing paused") }
    } catch {
      update("error", "Unlock your phone and reopen ChatScan after finishing a scan, or pair again.")
      // Even an unreadable grant must remain removable while offline.
      state["remembered"] = "yes"
    }
  }
  private func reconnect(_ generation: Int) {
    guard generation == self.generation, active, !paused, let pairing else { return }
    session?.invalidateAndCancel()
    configureSession(pairing)
    if token != nil { poll(generation); return }
    guard let grant else { return }
    post("resume", bearer: grant.credential, body: payload()) { result in
      guard generation == self.generation else { return }
      do {
        let response = try result.get()
        guard let token = self.validToken(response["sessionToken"]) else { throw URLError(.badServerResponse) }
        self.token = token; self.connected(); self.poll(generation)
      } catch { self.retry(generation, error: error) }
    }
  }
  private func retry(_ generation: Int, error: Error) {
    let unauthorized = (error as? URLError)?.code == .userAuthenticationRequired
    if unauthorized && (token == nil || grant == nil) {
      stop(forget: true)
      update("error", "Pair again using a fresh QR code.")
      return
    }
    if unauthorized { token = nil }
    failures = min(5, failures + 1)
    update("retrying", failures < 3 ? "Waiting for your computer…" : "Check Wi-Fi and open the plugin, or scan a fresh QR code if your computer’s address changed.")
    queue.asyncAfter(deadline: .now() + Double(1 << failures)) { self.reconnect(generation) }
  }
  private func configureSession(_ pairing: ChatScanPairing) {
    let delegate = ChatScanPinnedSession(pairing); pinDelegate = delegate
    let config = URLSessionConfiguration.ephemeral
    config.timeoutIntervalForRequest = 30; config.timeoutIntervalForResource = 35
    config.httpMaximumConnectionsPerHost = 2; config.urlCache = nil
    config.httpCookieStorage = nil; config.urlCredentialStorage = nil
    session = URLSession(configuration: config, delegate: delegate, delegateQueue: nil)
  }
  private func update(_ value: String, _ message: String) {
    state = ["state": value, "message": message, "projectId": files?.project ?? "", "projectName": projectName,
             "host": pairing?.endpoint.host ?? "", "remembered": grant == nil ? "no" : "yes"]
  }
  func setActive(_ value: Bool, root: URL? = nil) {
    queue.async {
      let restoring = value && !self.restored && root != nil
      guard restoring || self.active != value else { return }
      self.active = value; self.generation += 1
      self.session?.invalidateAndCancel(); self.session = nil
      if restoring, let root { self.restore(root: root) }
      if self.paused { return }
      guard self.token != nil || self.grant != nil else {
        if self.pairing != nil { self.stop(forget: true) }
        return
      }
      if value { self.update("connecting", "Reconnecting…"); self.reconnect(self.generation) }
      else { self.update("paused", "Paused while ChatScan is in the background") }
    }
  }
  private func stop(forget: Bool) {
    if let token { post("disconnect", bearer: token, body: ["forget": forget]) { _ in } }
    generation += 1; token = nil
    session?.finishTasksAndInvalidate(); session = nil; pinDelegate = nil
    if forget || grant == nil {
      ComputerGrant.clear()
      grant = nil; paused = false; files = nil; pairing = nil; projectName = ""
      update("disconnected", "Disconnected")
    } else {
      paused = true; UserDefaults.standard.set(true, forKey: ComputerGrant.pauseKey)
      update("paused", "Sharing paused")
    }
  }
  func disconnect() { queue.async { self.stop(forget: false) } }
  func forget() { queue.async { self.stop(forget: true) } }
  func resume() {
    queue.async {
      guard self.paused, self.active, self.grant != nil else { return }
      self.paused = false; UserDefaults.standard.removeObject(forKey: ComputerGrant.pauseKey)
      self.generation += 1; self.failures = 0
      self.update("connecting", "Reconnecting…"); self.reconnect(self.generation)
    }
  }
  private func poll(_ generation: Int) {
    guard generation == self.generation, active, let token else { return }
    post("poll", bearer: token, body: [:]) { result in
      guard generation == self.generation, self.active else { return }
      switch result {
      case .failure(let error): self.retry(generation, error: error)
      case .success(let response):
        self.connected()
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
            if let http = response as? HTTPURLResponse, [401, 403].contains(http.statusCode) { throw URLError(.userAuthenticationRequired) }
            guard let http = response as? HTTPURLResponse, http.statusCode == 200, let data, data.count <= 12 * 1024 * 1024, let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw URLError(.badServerResponse) }
            completion(.success(json))
          } catch { completion(.failure(error)) }
        }
      }
    } catch { completion(.failure(error)) }
  }
}
