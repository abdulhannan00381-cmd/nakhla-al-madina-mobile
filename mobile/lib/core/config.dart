/// Where the backend lives. Set at build time:
///   flutter build apk --dart-define=API_BASE_URL=https://api.example.com
/// The default reaches a backend running on the same computer as the Android emulator.
const String apiBaseUrl = String.fromEnvironment('API_BASE_URL', defaultValue: 'http://10.0.2.2:4000');

String get apiOrigin => Uri.parse(apiBaseUrl).origin;

/// Media URLs are built by the server from its PUBLIC_BASE_URL. When that is a
/// local address the phone cannot reach, rewrite it to the API origin.
String mediaUrl(String? url) {
  if (url == null || url.isEmpty) return '';
  final u = Uri.tryParse(url);
  if (u == null) return url;
  if (u.host == 'localhost' || u.host == '127.0.0.1') {
    final base = Uri.parse(apiBaseUrl);
    return u.replace(scheme: base.scheme, host: base.host, port: base.hasPort ? base.port : null).toString();
  }
  return url;
}
