import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/api.dart';
import '../core/money.dart';
import '../core/state.dart';
import '../widgets/common.dart';
import 'cart_screen.dart';
import 'orders_screens.dart';

class CheckoutScreen extends StatefulWidget {
  const CheckoutScreen({super.key});
  @override
  State<CheckoutScreen> createState() => _CheckoutScreenState();
}

class _CheckoutScreenState extends State<CheckoutScreen> {
  final _form = GlobalKey<FormState>();
  final _name = TextEditingController(), _phone = TextEditingController(), _email = TextEditingController();
  final _city = TextEditingController(), _area = TextEditingController(), _line1 = TextEditingController(), _line2 = TextEditingController(), _notes = TextEditingController();
  List<Json> _addresses = [];
  int? _addressId;
  bool _saveAddress = true;
  Json? _delivery;
  String? _zoneCity, _date, _slot;
  String _payment = 'cod';
  bool _placing = false;
  final String _idem = newIdempotencyKey();

  @override
  void initState() {
    super.initState();
    final c = context.read<AuthState>().customer!;
    _name.text = c['name'] ?? '';
    _email.text = c['email'] ?? '';
    _phone.text = c['phone'] ?? '';
    final country = context.app.country;
    if (country?['codEnabled'] != true && country?['cardEnabled'] == true && context.app.cardAvailable) _payment = 'card';
    _load();
  }

  Future<void> _load() async {
    try {
      final code = context.app.countryCode;
      final a = (await api.get('/me/addresses') as List).cast<Json>();
      final d = await api.get('/public/countries/$code/delivery') as Json;
      if (!mounted) return;
      setState(() { _addresses = a.where((x) => x['countryCode'] == code).toList(); _delivery = d; });
      if (_addresses.isNotEmpty) _pickAddress(_addresses.first);
    } catch (_) {}
  }

  void _pickAddress(Json? a) {
    setState(() {
      _addressId = a?['id'];
      if (a != null) {
        _name.text = a['fullName'];
        _phone.text = a['phone'];
        _city.text = a['city'];
        _area.text = a['area'] ?? '';
        _line1.text = a['line1'];
        _line2.text = a['line2'] ?? '';
        _notes.text = a['instructions'] ?? '';
        _zoneCity = _zones.expand((z) => (z['cities'] as List).cast<String>()).where((c) => c.toLowerCase() == (a['city'] as String).toLowerCase()).firstOrNull;
      } else {
        for (final c in [_city, _area, _line1, _line2, _notes]) { c.clear(); }
        _zoneCity = null;
      }
      _date = null;
      _slot = null;
    });
    _reprice();
  }

  List<Json> get _zones => ((_delivery?['zones'] as List?) ?? []).cast<Json>();
  Json? get _zone => _zoneCity == null ? null : _zones.where((z) => (z['cities'] as List).contains(_zoneCity)).firstOrNull;

  Future<void> _reprice() async {
    try { await context.read<CartState>().priceFor(_zoneCity ?? (_city.text.isEmpty ? null : _city.text)); } catch (_) {}
  }

  Future<void> _place() async {
    if (!_form.currentState!.validate()) return;
    final cartState = context.read<CartState>();
    if (_zones.isNotEmpty && _zone == null) { context.toast(context.t('checkout.city')); return; }
    setState(() => _placing = true);
    final ok = await guard(context, () async {
      final r = await api.post('/me/orders', {
        'cartToken': cartState.token,
        'paymentMethod': _payment,
        'contactName': _name.text.trim(),
        'contactPhone': _phone.text.trim(),
        'contactEmail': _email.text.trim(),
        'countryCode': context.app.countryCode,
        'city': _zoneCity ?? _city.text.trim(),
        'area': _area.text.trim().isEmpty ? null : _area.text.trim(),
        'line1': _line1.text.trim(),
        'line2': _line2.text.trim().isEmpty ? null : _line2.text.trim(),
        'instructions': _notes.text.trim().isEmpty ? null : _notes.text.trim(),
        'deliveryDate': _date,
        'deliverySlot': _slot,
        'saveAddress': _addressId == null && _saveAddress,
      }, {'Idempotency-Key': _idem}) as Json;
      await cartState.reset();
      final order = (r['order'] as Map).cast<String, dynamic>();
      final payUrl = r['paymentUrl'] as String?;
      if (payUrl != null) await launchUrl(Uri.parse(payUrl), mode: LaunchMode.externalApplication);
      if (!mounted) return;
      Navigator.of(context).pushAndRemoveUntil(MaterialPageRoute(builder: (_) => OrderPlacedScreen(order: order)), (r) => r.isFirst);
    });
    if (!ok && mounted) {
      setState(() => _placing = false);
      await cartState.load();
    }
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final cart = context.watch<CartState>().cart;
    final country = context.app.country;
    String? req(String? v) => (v == null || v.trim().isEmpty) ? context.t('error.required') : null;
    if (cart == null) return const Scaffold(body: Center(child: CircularProgressIndicator()));
    final zone = _zone;
    return Scaffold(
      appBar: AppBar(title: Text(context.t('checkout.title'))),
      body: Form(
        key: _form,
        child: ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 32), children: [
          _Step(n: 1, title: context.t('checkout.address')),
          if (_addresses.isNotEmpty)
            RadioGroup<int?>(
              groupValue: _addressId,
              onChanged: (id) => _pickAddress(_addresses.where((a) => a['id'] == id).firstOrNull),
              child: Column(children: [
                for (final a in _addresses)
                  RadioListTile<int?>(value: a['id'] as int, title: Text(a['label'] ?? a['fullName'], style: const TextStyle(fontWeight: FontWeight.w600)), subtitle: Text('${a['line1']}, ${a['city']}')),
                RadioListTile<int?>(value: null, title: Text(context.t('checkout.new_address'))),
              ]),
            ),
          const SizedBox(height: 8),
          TextFormField(controller: _name, decoration: InputDecoration(labelText: context.t('checkout.name')), validator: req, textCapitalization: TextCapitalization.words),
          const SizedBox(height: 10),
          TextFormField(controller: _phone, keyboardType: TextInputType.phone, decoration: InputDecoration(labelText: context.t('checkout.phone'), hintText: '+971 5X XXX XXXX'), validator: (v) => RegExp(r'^\+?[0-9 ()-]{7,20}$').hasMatch(v?.trim() ?? '') ? null : context.t('error.invalid_phone')),
          const SizedBox(height: 10),
          TextFormField(controller: _email, keyboardType: TextInputType.emailAddress, decoration: InputDecoration(labelText: context.t('checkout.email')), validator: (v) => RegExp(r'^\S+@\S+\.\S+$').hasMatch(v?.trim() ?? '') ? null : context.t('error.invalid_email')),
          const SizedBox(height: 10),
          InputDecorator(decoration: InputDecoration(labelText: context.t('checkout.country')), child: Text(country?['name'] ?? '')),
          const SizedBox(height: 10),
          if (_zones.isNotEmpty)
            DropdownButtonFormField<String>(
              initialValue: _zoneCity,
              decoration: InputDecoration(labelText: context.t('checkout.city')),
              items: [for (final z in _zones) for (final c in (z['cities'] as List).cast<String>()) DropdownMenuItem(value: c, child: Text(c))],
              onChanged: (v) { setState(() { _zoneCity = v; _date = null; _slot = null; }); _reprice(); },
              validator: (v) => v == null ? context.t('error.required') : null,
            )
          else
            TextFormField(controller: _city, decoration: InputDecoration(labelText: context.t('checkout.city')), validator: req, onEditingComplete: _reprice),
          const SizedBox(height: 10),
          TextFormField(controller: _area, decoration: InputDecoration(labelText: '${context.t('checkout.area')} (${context.t('common.optional')})')),
          const SizedBox(height: 10),
          TextFormField(controller: _line1, decoration: InputDecoration(labelText: context.t('checkout.line1')), validator: (v) => (v?.trim().length ?? 0) < 3 ? context.t('error.required') : null),
          const SizedBox(height: 10),
          TextFormField(controller: _line2, decoration: InputDecoration(labelText: '${context.t('checkout.line2')} (${context.t('common.optional')})')),
          const SizedBox(height: 10),
          TextFormField(controller: _notes, maxLines: 2, decoration: InputDecoration(labelText: context.t('checkout.instructions'), hintText: context.t('checkout.instructions_hint'))),
          if (_addressId == null) CheckboxListTile(contentPadding: EdgeInsets.zero, value: _saveAddress, onChanged: (v) => setState(() => _saveAddress = v ?? false), title: Text(context.t('checkout.save_address'))),
          if (zone != null && ((zone['dates'] as List).isNotEmpty)) ...[
            _Step(n: 2, title: context.t('checkout.delivery_time')),
            Wrap(spacing: 8, runSpacing: 8, children: [for (final d in (zone['dates'] as List).cast<String>().take(10)) ChoiceChip(label: Text(_fmtDate(d)), selected: _date == d, onSelected: (s) => setState(() => _date = s ? d : null))]),
            if ((zone['slots'] as List).isNotEmpty) ...[
              const SizedBox(height: 8),
              Wrap(spacing: 8, runSpacing: 8, children: [for (final s in (zone['slots'] as List).cast<String>()) ChoiceChip(label: Text(s), selected: _slot == s, onSelected: (x) => setState(() => _slot = x ? s : null))]),
            ],
          ] else if ((_delivery?['deliveryEstimate'] ?? '').toString().isNotEmpty)
            Padding(padding: const EdgeInsets.only(top: 8), child: Row(children: [Icon(Icons.local_shipping_outlined, color: cs.primary), const SizedBox(width: 8), Text(_delivery!['deliveryEstimate'])])),
          _Step(n: zone != null ? 3 : 2, title: context.t('checkout.payment')),
          if (country?['codEnabled'] == true)
            _PayOption(value: 'cod', group: _payment, icon: Icons.payments_outlined, title: context.t('checkout.payment.cod'), note: context.t('checkout.payment.cod_note'), onTap: () => setState(() => _payment = 'cod')),
          if (country?['cardEnabled'] == true && context.app.cardAvailable)
            _PayOption(value: 'card', group: _payment, icon: Icons.credit_card_rounded, title: context.t('checkout.payment.card'), note: context.t('checkout.payment.card_note'), onTap: () => setState(() => _payment = 'card')),
          _Step(n: zone != null ? 4 : 3, title: context.t('checkout.summary')),
          for (final it in context.read<CartState>().items)
            Padding(padding: const EdgeInsets.symmetric(vertical: 3), child: Row(children: [Expanded(child: Text('${it['quantity']} × ${it['name']}')), Text(formatMoney(it['lineTotalMinor'], cart['currency'], cart['minorUnit']))])),
          const SizedBox(height: 8),
          CartTotals(cart: cart),
          const SizedBox(height: 8),
          Text(context.t('checkout.note'), style: TextStyle(color: cs.onSurfaceVariant, fontSize: 12), textAlign: TextAlign.center),
          const SizedBox(height: 16),
          FilledButton(
            onPressed: _placing ? null : _place,
            child: _placing ? Text(context.t('checkout.placing')) : Text(context.t('checkout.confirm', {'total': formatMoney(cart['totals']['totalMinor'], cart['currency'], cart['minorUnit'])})),
          ),
        ]),
      ),
    );
  }

  String _fmtDate(String iso) {
    final d = DateTime.parse(iso);
    const wd = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const mo = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return '${wd[d.weekday - 1]} ${d.day} ${mo[d.month - 1]}';
  }
}

class _Step extends StatelessWidget {
  const _Step({required this.n, required this.title});
  final int n;
  final String title;
  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.only(top: 22, bottom: 10),
      child: Row(children: [
        CircleAvatar(radius: 13, backgroundColor: cs.primary, child: Text('$n', style: TextStyle(color: cs.onPrimary, fontWeight: FontWeight.w800, fontSize: 13))),
        const SizedBox(width: 10),
        Text(title, style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800)),
      ]),
    );
  }
}

class _PayOption extends StatelessWidget {
  const _PayOption({required this.value, required this.group, required this.icon, required this.title, required this.note, required this.onTap});
  final String value, group, title, note;
  final IconData icon;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final on = value == group;
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(borderRadius: BorderRadius.circular(14), border: Border.all(color: on ? cs.primary : cs.outlineVariant, width: on ? 2 : 1), color: on ? cs.primary.withValues(alpha: 0.06) : null),
          child: Row(children: [
            Icon(icon, color: cs.primary),
            const SizedBox(width: 12),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(title, style: const TextStyle(fontWeight: FontWeight.w700)), Text(note, style: TextStyle(color: cs.onSurfaceVariant, fontSize: 12))])),
            Icon(on ? Icons.radio_button_checked_rounded : Icons.radio_button_off_rounded, color: on ? cs.primary : cs.outline),
          ]),
        ),
      ),
    );
  }
}
