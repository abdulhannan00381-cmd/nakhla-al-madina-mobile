import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:webview_flutter/webview_flutter.dart';
import '../core/config.dart';
import '../widgets/common.dart';

/// The store's admin panel (same one served at /admin on the web).
/// Admin accounts are separate from customer accounts: the panel has its own
/// sign-in, roles and two-step verification, checked by the server.
class AdminScreen extends StatefulWidget {
  const AdminScreen({super.key});
  @override
  State<AdminScreen> createState() => _AdminScreenState();
}

class _AdminScreenState extends State<AdminScreen> {
  late final WebViewController _web;
  int _progress = 0;
  String? _error;
  final _url = Uri.parse('$apiOrigin/admin/');

  @override
  void initState() {
    super.initState();
    _web = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setNavigationDelegate(NavigationDelegate(
        onProgress: (p) => setState(() => _progress = p),
        onWebResourceError: (e) {
          if (e.isForMainFrame ?? true) setState(() => _error = e.description);
        },
        onNavigationRequest: (r) {
          final u = Uri.parse(r.url);
          // Stay inside the admin panel; open anything else in the browser.
          if (u.origin == _url.origin) return NavigationDecision.navigate;
          launchUrl(u, mode: LaunchMode.externalApplication);
          return NavigationDecision.prevent;
        },
      ))
      ..loadRequest(_url);
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop) return;
        if (await _web.canGoBack()) {
          _web.goBack();
        } else if (context.mounted) {
          Navigator.of(context).pop();
        }
      },
      child: Scaffold(
        appBar: AppBar(
          title: Text(context.t('admin.title')),
          actions: [
            IconButton(tooltip: context.t('common.retry'), onPressed: () { setState(() => _error = null); _web.reload(); }, icon: const Icon(Icons.refresh_rounded)),
            IconButton(tooltip: context.t('admin.open_browser'), onPressed: () => launchUrl(_url, mode: LaunchMode.externalApplication), icon: const Icon(Icons.open_in_browser_rounded)),
          ],
          bottom: _progress < 100 ? PreferredSize(preferredSize: const Size.fromHeight(3), child: LinearProgressIndicator(value: _progress / 100, minHeight: 3)) : null,
        ),
        body: _error != null
            ? ErrorRetry(message: _error!, onRetry: () { setState(() => _error = null); _web.loadRequest(_url); })
            : SafeArea(top: false, child: WebViewWidget(controller: _web)),
      ),
    );
  }
}
