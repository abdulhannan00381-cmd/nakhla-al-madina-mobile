import 'package:flutter_widget_from_html_core/flutter_widget_from_html_core.dart';
import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/api.dart';
import '../core/state.dart';
import '../widgets/common.dart';
import 'admin_screen.dart';
import 'auth_screens.dart';
import 'orders_screens.dart';

class AccountScreen extends StatelessWidget {
  const AccountScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final app = context.watch<AppState>();
    final auth = context.watch<AuthState>();
    final cs = Theme.of(context).colorScheme;
    final c = auth.customer;
    Widget tile(IconData i, String key, VoidCallback onTap, {Widget? trailing}) => ListTile(leading: Icon(i, color: cs.primary), title: Text(app.t(key)), trailing: trailing ?? const Icon(Icons.chevron_right_rounded), onTap: onTap);
    return Scaffold(
      appBar: AppBar(title: Text(app.t('account.title'))),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Card(
          color: cs.primary.withValues(alpha: 0.08),
          child: Padding(
            padding: const EdgeInsets.all(18),
            child: c == null
                ? Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(app.t('account.guest.title'), style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
                    const SizedBox(height: 4),
                    Text(app.t('account.guest.body'), style: TextStyle(color: cs.onSurfaceVariant)),
                    const SizedBox(height: 14),
                    Row(children: [
                      Expanded(child: FilledButton(onPressed: () => context.push(const SignInScreen()), child: Text(app.t('auth.sign_in')))),
                      const SizedBox(width: 10),
                      Expanded(child: OutlinedButton(onPressed: () => context.push(const RegisterScreen()), child: Text(app.t('auth.register')))),
                    ]),
                  ])
                : Row(children: [
                    CircleAvatar(radius: 28, backgroundColor: cs.primary, child: Text((c['name'] as String).characters.first.toUpperCase(), style: TextStyle(color: cs.onPrimary, fontSize: 22, fontWeight: FontWeight.w800))),
                    const SizedBox(width: 14),
                    Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(c['name'], style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800)), Text(c['email'], style: TextStyle(color: cs.onSurfaceVariant))])),
                  ]),
          ),
        ),
        const SizedBox(height: 12),
        if (c != null)
          Card(
            child: Column(children: [
              tile(Icons.receipt_long_outlined, 'account.orders', () => context.push(const OrdersScreen())),
              tile(Icons.location_on_outlined, 'account.addresses', () => context.push(const AddressesScreen())),
              tile(Icons.notifications_none_rounded, 'account.notifications', () => context.push(const NotificationsScreen())),
              tile(Icons.person_outline_rounded, 'account.profile', () => context.push(const ProfileScreen())),
            ]),
          ),
        const SizedBox(height: 12),
        Card(
          child: Column(children: [
            ListTile(
              leading: Icon(Icons.palette_outlined, color: cs.primary),
              title: Text(app.t('account.appearance')),
              trailing: DropdownButton<ThemeMode>(
                value: app.themeMode,
                underline: const SizedBox.shrink(),
                onChanged: (m) => app.setTheme(m!),
                items: [
                  DropdownMenuItem(value: ThemeMode.system, child: Text(app.t('account.theme.system'))),
                  DropdownMenuItem(value: ThemeMode.light, child: Text(app.t('account.theme.light'))),
                  DropdownMenuItem(value: ThemeMode.dark, child: Text(app.t('account.theme.dark'))),
                ],
              ),
            ),
            tile(Icons.support_agent_rounded, 'info.support', () => context.push(const SupportScreen())),
            for (final p in app.pages) ListTile(leading: Icon(Icons.article_outlined, color: cs.primary), title: Text(p['title']), trailing: const Icon(Icons.chevron_right_rounded), onTap: () => context.push(InfoPageScreen(slug: p['slug'], title: p['title']))),
          ]),
        ),
        const SizedBox(height: 12),
        Card(child: tile(Icons.admin_panel_settings_outlined, 'admin.sign_in', () => context.push(const AdminScreen()))),
        if (c != null) ...[
          const SizedBox(height: 12),
          Card(
            child: Column(children: [
              ListTile(leading: Icon(Icons.logout_rounded, color: cs.primary), title: Text(app.t('account.logout')), onTap: () async {
                await auth.logout();
                if (context.mounted) await guard(context, context.read<CartState>().reset);
              }),
              ListTile(leading: Icon(Icons.delete_outline_rounded, color: cs.error), title: Text(app.t('account.delete'), style: TextStyle(color: cs.error)), onTap: () => _delete(context)),
            ]),
          ),
        ],
        const SizedBox(height: 20),
        Center(child: Text(app.appName, style: TextStyle(color: cs.onSurfaceVariant, fontSize: 12))),
      ]),
    );
  }

  Future<void> _delete(BuildContext context) async {
    final pw = TextEditingController();
    final yes = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text(context.t('account.delete')),
        content: Column(mainAxisSize: MainAxisSize.min, children: [Text(context.t('account.delete.confirm')), const SizedBox(height: 12), TextField(controller: pw, obscureText: true, decoration: InputDecoration(labelText: context.t('auth.current_password')))]),
        actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: Text(context.t('common.cancel'))), FilledButton(style: FilledButton.styleFrom(backgroundColor: Theme.of(context).colorScheme.error), onPressed: () => Navigator.pop(c, true), child: Text(context.t('common.delete')))],
      ),
    );
    if (yes != true || !context.mounted) return;
    final ok = await guard(context, () => api.delete('/me', {'password': pw.text}));
    if (ok && context.mounted) {
      await api.clearSession();
      if (!context.mounted) return;
      context.read<AuthState>().expired();
      await context.read<CartState>().reset();
      if (context.mounted) context.toast(context.t('account.delete.done'));
    }
  }
}

class ProfileScreen extends StatefulWidget {
  const ProfileScreen({super.key});
  @override
  State<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends State<ProfileScreen> {
  late final _name = TextEditingController(text: context.read<AuthState>().customer?['name']);
  late final _phone = TextEditingController(text: context.read<AuthState>().customer?['phone']);
  final _cur = TextEditingController(), _new = TextEditingController();
  late bool _marketing = context.read<AuthState>().customer?['marketingOptIn'] == true;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(context.t('account.profile'))),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        TextField(controller: _name, decoration: InputDecoration(labelText: context.t('auth.name'))),
        const SizedBox(height: 12),
        TextField(controller: _phone, keyboardType: TextInputType.phone, decoration: InputDecoration(labelText: context.t('auth.phone'))),
        SwitchListTile(contentPadding: EdgeInsets.zero, title: Text(context.t('notifications.title')), subtitle: Text(context.t('notifications.empty.body')), value: _marketing, onChanged: (v) => setState(() => _marketing = v)),
        FilledButton(
          onPressed: () async {
            if (await guard(context, () => context.read<AuthState>().update({'name': _name.text.trim(), 'phone': _phone.text.trim().isEmpty ? null : _phone.text.trim(), 'marketingOptIn': _marketing})) && context.mounted) context.toast(context.t('common.done'));
          },
          child: Text(context.t('common.save')),
        ),
        const SizedBox(height: 32),
        Text(context.t('account.change_password'), style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800)),
        const SizedBox(height: 12),
        TextField(controller: _cur, obscureText: true, decoration: InputDecoration(labelText: context.t('auth.current_password'))),
        const SizedBox(height: 12),
        TextField(controller: _new, obscureText: true, decoration: InputDecoration(labelText: context.t('auth.reset.new_password'), helperText: context.t('auth.password_rules'))),
        const SizedBox(height: 12),
        FilledButton.tonal(
          onPressed: () async {
            if (await guard(context, () => api.post('/me/password', {'currentPassword': _cur.text, 'newPassword': _new.text})) && context.mounted) {
              _cur.clear();
              _new.clear();
              context.toast(context.t('common.done'));
            }
          },
          child: Text(context.t('account.change_password')),
        ),
      ]),
    );
  }
}

class AddressesScreen extends StatefulWidget {
  const AddressesScreen({super.key});
  @override
  State<AddressesScreen> createState() => _AddressesScreenState();
}

class _AddressesScreenState extends State<AddressesScreen> {
  List<Json>? _items;
  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    await guard(context, () async {
      final a = (await api.get('/me/addresses') as List).cast<Json>();
      setState(() => _items = a);
    });
  }

  Future<void> _edit([Json? a]) async {
    final saved = await context.push<bool>(AddressFormScreen(address: a));
    if (saved == true) _load();
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(title: Text(context.t('account.addresses'))),
      floatingActionButton: FloatingActionButton.extended(onPressed: () => _edit(), icon: const Icon(Icons.add_location_alt_outlined), label: Text(context.t('addresses.add'))),
      body: _items == null
          ? const Center(child: CircularProgressIndicator())
          : _items!.isEmpty
              ? EmptyView(icon: Icons.location_off_outlined, title: context.t('addresses.empty.title'), body: context.t('addresses.empty.body'))
              : ListView(padding: const EdgeInsets.fromLTRB(16, 16, 16, 96), children: [
                  for (final a in _items!)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 10),
                      child: Card(
                        child: ListTile(
                          onTap: () => _edit(a),
                          leading: Icon(Icons.location_on_outlined, color: cs.primary),
                          title: Row(children: [Flexible(child: Text(a['label'] ?? a['fullName'], style: const TextStyle(fontWeight: FontWeight.w700))), if (a['isDefault'] == true) Padding(padding: const EdgeInsets.only(left: 8), child: Chip(label: Text(context.t('addresses.default')), visualDensity: VisualDensity.compact))]),
                          subtitle: Text('${a['line1']}${a['line2'] != null ? ', ${a['line2']}' : ''}\n${[a['area'], a['city']].whereType<String>().join(', ')} · ${a['phone']}'),
                          isThreeLine: true,
                          trailing: IconButton(icon: const Icon(Icons.delete_outline_rounded), onPressed: () async { if (await guard(context, () => api.delete('/me/addresses/${a['id']}'))) _load(); }),
                        ),
                      ),
                    ),
                ]),
    );
  }
}

class AddressFormScreen extends StatefulWidget {
  const AddressFormScreen({super.key, this.address});
  final Json? address;
  @override
  State<AddressFormScreen> createState() => _AddressFormScreenState();
}

class _AddressFormScreenState extends State<AddressFormScreen> {
  final _form = GlobalKey<FormState>();
  late final Map<String, TextEditingController> _c = {
    for (final k in ['label', 'fullName', 'phone', 'city', 'area', 'line1', 'line2', 'instructions']) k: TextEditingController(text: _initial(k)),
  };

  String? _initial(String k) {
    final v = widget.address?[k]?.toString();
    if (v != null) return v;
    final me = context.read<AuthState>().customer;
    if (k == 'fullName') return me?['name'] as String?;
    if (k == 'phone') return me?['phone'] as String?;
    return null;
  }

  late bool _default = widget.address?['isDefault'] == true;

  @override
  Widget build(BuildContext context) {
    String? req(String? v) => (v ?? '').trim().length < 2 ? context.t('error.required') : null;
    Widget f(String k, String label, {String? Function(String?)? v, TextInputType? type}) => Padding(padding: const EdgeInsets.only(bottom: 12), child: TextFormField(controller: _c[k], keyboardType: type, validator: v, decoration: InputDecoration(labelText: label)));
    return Scaffold(
      appBar: AppBar(title: Text(context.t(widget.address == null ? 'addresses.add' : 'common.edit'))),
      body: Form(
        key: _form,
        child: ListView(padding: const EdgeInsets.all(16), children: [
          f('label', context.t('addresses.label')),
          f('fullName', context.t('checkout.name'), v: req),
          f('phone', context.t('checkout.phone'), type: TextInputType.phone, v: (x) => RegExp(r'^\+?[0-9 ()-]{7,20}$').hasMatch(x?.trim() ?? '') ? null : context.t('error.invalid_phone')),
          f('city', context.t('checkout.city'), v: req),
          f('area', context.t('checkout.area')),
          f('line1', context.t('checkout.line1'), v: req),
          f('line2', context.t('checkout.line2')),
          f('instructions', context.t('checkout.instructions')),
          SwitchListTile(contentPadding: EdgeInsets.zero, title: Text(context.t('addresses.make_default')), value: _default, onChanged: (v) => setState(() => _default = v)),
          FilledButton(
            onPressed: () async {
              if (!_form.currentState!.validate()) return;
              final body = {for (final e in _c.entries) e.key: e.value.text.trim().isEmpty ? null : e.value.text.trim(), 'countryCode': context.app.countryCode, 'isDefault': _default};
              final ok = await guard(context, () => widget.address == null ? api.post('/me/addresses', body) : api.put('/me/addresses/${widget.address!['id']}', body));
              if (ok && context.mounted) Navigator.of(context).pop(true);
            },
            child: Text(context.t('common.save')),
          ),
        ]),
      ),
    );
  }
}

class NotificationsScreen extends StatefulWidget {
  const NotificationsScreen({super.key});
  @override
  State<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends State<NotificationsScreen> {
  List<Json>? _items;
  @override
  void initState() {
    super.initState();
    guard(context, () async {
      final d = await api.get('/me/notifications') as Json;
      setState(() => _items = (d['items'] as List).cast<Json>());
      if ((d['unread'] as int) > 0) await api.post('/me/notifications/read', {});
    });
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(title: Text(context.t('notifications.title'))),
      body: _items == null
          ? const Center(child: CircularProgressIndicator())
          : _items!.isEmpty
              ? EmptyView(icon: Icons.notifications_none_rounded, title: context.t('notifications.empty.title'), body: context.t('notifications.empty.body'))
              : ListView.separated(
                  itemCount: _items!.length,
                  separatorBuilder: (_, _) => const Divider(height: 1),
                  itemBuilder: (_, i) {
                    final n = _items![i];
                    return ListTile(
                      leading: CircleAvatar(backgroundColor: cs.primary.withValues(alpha: 0.12), child: Icon(n['kind'] == 'order_status' ? Icons.local_shipping_outlined : Icons.local_offer_outlined, color: cs.primary)),
                      title: Text(n['title'] ?? '', style: TextStyle(fontWeight: n['readAt'] == null ? FontWeight.w800 : FontWeight.w500)),
                      subtitle: Text('${n['body'] ?? ''}\n${fmtDateTime(n['createdAt'])}'),
                      isThreeLine: true,
                    );
                  },
                ),
    );
  }
}

class InfoPageScreen extends StatefulWidget {
  const InfoPageScreen({super.key, required this.slug, required this.title});
  final String slug, title;
  @override
  State<InfoPageScreen> createState() => _InfoPageScreenState();
}

class _InfoPageScreenState extends State<InfoPageScreen> {
  Json? _p;
  String? _error;
  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final p = await api.get('/public/pages/${widget.slug}') as Json;
      setState(() => _p = p);
    } catch (e) {
      setState(() => _error = e.toString());
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(widget.title)),
        body: _p == null
            ? (_error != null ? ErrorRetry(message: _error!, onRetry: _load) : const Center(child: CircularProgressIndicator()))
            : SingleChildScrollView(
                padding: const EdgeInsets.all(20),
                child: HtmlWidget(_p!['html'], textStyle: const TextStyle(height: 1.5, fontSize: 15), onTapUrl: (u) => launchUrl(Uri.parse(u), mode: LaunchMode.externalApplication)),
              ),
      );
}

class SupportScreen extends StatelessWidget {
  const SupportScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final app = context.watch<AppState>();
    final c = app.contact;
    final cs = Theme.of(context).colorScheme;
    final social = app.social.entries.where((e) => e.value != null && e.value.toString().isNotEmpty).toList();
    void open(String url) => launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);
    String digits(String s) => s.replaceAll(RegExp(r'[^0-9+]'), '');
    return Scaffold(
      appBar: AppBar(title: Text(app.t('support.title'))),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Text(app.t('support.body', {'hours': c['hours'] ?? ''}), style: TextStyle(color: cs.onSurfaceVariant, fontSize: 15)),
        const SizedBox(height: 16),
        Card(
          child: Column(children: [
            if ((c['phone'] ?? '').toString().isNotEmpty) ListTile(leading: Icon(Icons.call_outlined, color: cs.primary), title: Text(app.t('support.call')), subtitle: Text(c['phone']), onTap: () => open('tel:${digits(c['phone'])}')),
            if ((c['whatsapp'] ?? '').toString().isNotEmpty) ListTile(leading: Icon(Icons.chat_outlined, color: cs.primary), title: Text(app.t('support.whatsapp')), subtitle: Text(c['whatsapp']), onTap: () => open('https://wa.me/${digits(c['whatsapp']).replaceAll('+', '')}')),
            if ((c['email'] ?? '').toString().isNotEmpty) ListTile(leading: Icon(Icons.mail_outline_rounded, color: cs.primary), title: Text(app.t('support.email')), subtitle: Text(c['email']), onTap: () => open('mailto:${c['email']}')),
            if ((c['address'] ?? '').toString().isNotEmpty) ListTile(leading: Icon(Icons.storefront_outlined, color: cs.primary), title: Text(app.t('support.visit')), subtitle: Text(c['address']), onTap: c['mapUrl'] != null ? () => open(c['mapUrl']) : null),
          ]),
        ),
        const SizedBox(height: 12),
        Text(app.t('support.order_help'), style: TextStyle(color: cs.onSurfaceVariant, fontSize: 12)),
        if (social.isNotEmpty) ...[
          const SizedBox(height: 20),
          Text(app.t('support.follow'), style: const TextStyle(fontWeight: FontWeight.w800)),
          const SizedBox(height: 8),
          Wrap(spacing: 8, runSpacing: 8, children: [for (final s in social) ActionChip(avatar: const Icon(Icons.open_in_new_rounded, size: 16), label: Text(s.key == 'x' ? 'X' : s.key[0].toUpperCase() + s.key.substring(1)), onPressed: () => open(s.value))]),
        ],
      ]),
    );
  }
}
