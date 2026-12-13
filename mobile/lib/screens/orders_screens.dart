import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/api.dart';
import '../core/money.dart';
import '../core/state.dart';
import '../widgets/common.dart';
import 'shell.dart';

String fmtDateTime(String? iso) {
  if (iso == null) return '';
  final d = DateTime.parse(iso).toLocal();
  const mo = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  String two(int x) => x.toString().padLeft(2, '0');
  return '${d.day} ${mo[d.month - 1]} ${d.year}, ${two(d.hour)}:${two(d.minute)}';
}

class OrderPlacedScreen extends StatelessWidget {
  const OrderPlacedScreen({super.key, required this.order});
  final Json order;
  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Scaffold(
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(28),
          child: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Center(child: Container(padding: const EdgeInsets.all(26), decoration: BoxDecoration(color: cs.primary.withValues(alpha: 0.12), shape: BoxShape.circle), child: Icon(Icons.check_rounded, size: 72, color: cs.primary))),
            const SizedBox(height: 26),
            Text(context.t('order.confirmed.title'), textAlign: TextAlign.center, style: Theme.of(context).textTheme.headlineMedium?.copyWith(fontWeight: FontWeight.w800)),
            const SizedBox(height: 10),
            Text(context.t('order.confirmed.body', {'number': order['number']}), textAlign: TextAlign.center, style: TextStyle(color: cs.onSurfaceVariant, fontSize: 16, height: 1.4)),
            const SizedBox(height: 16),
            Text(formatMoney(order['totalMinor'], order['currency'], order['minorUnit']), textAlign: TextAlign.center, style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800, color: cs.primary)),
            const SizedBox(height: 36),
            FilledButton(onPressed: () => Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => OrderDetailScreen(id: order['id']))), child: Text(context.t('order.confirmed.track'))),
            const SizedBox(height: 10),
            OutlinedButton(onPressed: () => Navigator.of(context).pop(), child: Text(context.t('order.confirmed.continue'))),
          ]),
        ),
      ),
    );
  }
}

class OrdersScreen extends StatefulWidget {
  const OrdersScreen({super.key});
  @override
  State<OrdersScreen> createState() => _OrdersScreenState();
}

class _OrdersScreenState extends State<OrdersScreen> {
  List<Json>? _items;
  String? _error;
  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final d = await api.get('/me/orders') as Json;
      setState(() { _items = (d['items'] as List).cast<Json>(); _error = null; });
    } catch (e) {
      setState(() => _error = e.toString());
    }
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(title: Text(context.t('orders.title'))),
      body: _items == null
          ? (_error != null ? ErrorRetry(message: _error!, onRetry: _load) : const Center(child: CircularProgressIndicator()))
          : _items!.isEmpty
              ? EmptyView(icon: Icons.receipt_long_outlined, title: context.t('orders.empty.title'), body: context.t('orders.empty.body'), action: FilledButton(onPressed: () => Shell.goTo(context, 0), child: Text(context.t('cart.empty.cta'))))
              : RefreshIndicator(
                  onRefresh: _load,
                  child: ListView.separated(
                    padding: const EdgeInsets.all(16),
                    itemCount: _items!.length,
                    separatorBuilder: (_, _) => const SizedBox(height: 10),
                    itemBuilder: (_, i) {
                      final o = _items![i];
                      final items = (o['items'] as List).cast<Json>();
                      return Card(
                        clipBehavior: Clip.antiAlias,
                        child: InkWell(
                          onTap: () async { await context.push(OrderDetailScreen(id: o['id'])); _load(); },
                          child: Padding(
                            padding: const EdgeInsets.all(14),
                            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                              Row(children: [
                                Expanded(child: Text(context.t('order.number', {'number': o['number']}), style: const TextStyle(fontWeight: FontWeight.w800))),
                                _StatusChip(o['status']),
                              ]),
                              const SizedBox(height: 4),
                              Text(context.t('order.placed_on', {'date': fmtDateTime(o['placedAt'])}), style: TextStyle(color: cs.onSurfaceVariant, fontSize: 12)),
                              const SizedBox(height: 10),
                              Row(children: [
                                for (final it in items.take(4)) Padding(padding: const EdgeInsets.only(right: 6), child: SizedBox(width: 44, height: 44, child: NetImage((it['image'] as Map?)?['thumb'], radius: 8))),
                                if (items.length > 4) Text('+${items.length - 4}'),
                                const Spacer(),
                                Text(formatMoney(o['totalMinor'], o['currency'], o['minorUnit']), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
                              ]),
                            ]),
                          ),
                        ),
                      );
                    },
                  ),
                ),
    );
  }
}

class _StatusChip extends StatelessWidget {
  const _StatusChip(this.status);
  final String status;
  @override
  Widget build(BuildContext context) {
    final c = statusColor(context, status);
    return Container(padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4), decoration: BoxDecoration(color: c.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(20)), child: Text(orderStatusText(context, status), style: TextStyle(color: c, fontWeight: FontWeight.w700, fontSize: 12)));
  }
}

class OrderDetailScreen extends StatefulWidget {
  const OrderDetailScreen({super.key, required this.id});
  final int id;
  @override
  State<OrderDetailScreen> createState() => _OrderDetailScreenState();
}

class _OrderDetailScreenState extends State<OrderDetailScreen> {
  Json? _o;
  String? _error;
  static const _flow = ['RECEIVED', 'CONFIRMED', 'PROCESSING', 'PACKED', 'SHIPPED', 'OUT_FOR_DELIVERY', 'DELIVERED'];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final o = await api.get('/me/orders/${widget.id}') as Json;
      setState(() { _o = o; _error = null; });
    } catch (e) {
      setState(() => _error = e.toString());
    }
  }

  Future<void> _cancel() async {
    final reason = TextEditingController();
    final yes = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text(context.t('order.cancel')),
        content: Column(mainAxisSize: MainAxisSize.min, children: [Text(context.t('order.cancel.confirm')), const SizedBox(height: 12), TextField(controller: reason, decoration: InputDecoration(labelText: context.t('order.cancel.reason')))]),
        actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: Text(context.t('common.no'))), FilledButton(style: FilledButton.styleFrom(backgroundColor: Theme.of(context).colorScheme.error), onPressed: () => Navigator.pop(c, true), child: Text(context.t('order.cancel')))],
      ),
    );
    if (yes != true || !mounted) return;
    await guard(context, () async {
      final o = await api.post('/me/orders/${widget.id}/cancel', {if (reason.text.trim().isNotEmpty) 'reason': reason.text.trim()}) as Json;
      setState(() => _o = o);
    });
  }

  Future<void> _reorder() async {
    final cart = context.read<CartState>();
    await guard(context, () async {
      if (cart.token == null) await cart.load();
      final r = await api.post('/me/orders/${widget.id}/reorder', {'cartToken': cart.token}) as Json;
      await cart.load();
      if (!mounted) return;
      final un = (r['unavailable'] as List).length;
      context.toast([context.t('order.reorder.result', {'added': r['added']}), if (un > 0) context.t('order.reorder.unavailable', {'count': un})].join('\n'));
      Shell.goTo(context, 3);
    });
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final o = _o;
    if (o == null) return Scaffold(appBar: AppBar(), body: _error != null ? ErrorRetry(message: _error!, onRetry: _load) : const Center(child: CircularProgressIndicator()));
    String m(num v) => formatMoney(v, o['currency'], o['minorUnit']);
    final status = o['status'] as String;
    final step = _flow.indexOf(status);
    final timeline = (o['timeline'] as List).cast<Json>();
    final a = o['address'] as Map;
    final tracking = o['tracking'] as Map?;
    Widget row(String l, String v, {bool bold = false}) => Padding(padding: const EdgeInsets.symmetric(vertical: 3), child: Row(children: [Expanded(child: Text(l, style: TextStyle(fontWeight: bold ? FontWeight.w800 : null))), Text(v, style: TextStyle(fontWeight: bold ? FontWeight.w800 : FontWeight.w600))]));
    return Scaffold(
      appBar: AppBar(title: Text(context.t('order.number', {'number': o['number']}))),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.all(16), children: [
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [Expanded(child: Text(context.t('order.placed_on', {'date': fmtDateTime(o['placedAt'])}), style: TextStyle(color: cs.onSurfaceVariant))), _StatusChip(status)]),
                const SizedBox(height: 16),
                if (status == 'CANCELLED')
                  Text(o['cancelReason'] ?? orderStatusText(context, status), style: TextStyle(color: cs.error))
                else
                  for (var i = 0; i < _flow.length; i++)
                    _TimelineRow(
                      label: orderStatusText(context, _flow[i]),
                      at: timeline.where((t) => t['status'] == _flow[i]).map((t) => fmtDateTime(t['at'])).firstOrNull,
                      done: i <= step,
                      current: i == step,
                      last: i == _flow.length - 1,
                    ),
                if (tracking != null) ...[
                  const Divider(height: 24),
                  Text(context.t('order.tracking'), style: const TextStyle(fontWeight: FontWeight.w700)),
                  Text([tracking['carrier'], tracking['number']].whereType<String>().join(' · ')),
                  if (tracking['url'] != null) TextButton(onPressed: () => launchUrl(Uri.parse(tracking['url']), mode: LaunchMode.externalApplication), child: Text(context.t('order.tracking'))),
                ],
                if (o['deliveryDate'] != null) ...[const SizedBox(height: 8), Text('${context.t('order.delivery_slot')}: ${o['deliveryDate'].toString().substring(0, 10)} ${o['deliverySlot'] ?? ''}')],
              ]),
            ),
          ),
          const SizedBox(height: 12),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(context.t('order.items'), style: const TextStyle(fontWeight: FontWeight.w800)),
                const SizedBox(height: 8),
                for (final it in (o['items'] as List).cast<Json>())
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 6),
                    child: Row(children: [
                      SizedBox(width: 48, height: 48, child: NetImage((it['image'] as Map?)?['thumb'], radius: 8)),
                      const SizedBox(width: 10),
                      Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(it['name'], style: const TextStyle(fontWeight: FontWeight.w600)), Text('${it['quantity']} × ${m(it['unitPriceMinor'])}', style: TextStyle(color: cs.onSurfaceVariant, fontSize: 12))])),
                      Text(m(it['lineTotalMinor']), style: const TextStyle(fontWeight: FontWeight.w700)),
                    ]),
                  ),
                const Divider(height: 20),
                row(context.t('cart.subtotal'), m(o['subtotalMinor'])),
                if ((o['discountMinor'] as int) > 0) row(context.t('cart.discount'), '- ${m(o['discountMinor'])}'),
                row(context.t('cart.delivery_fee'), o['deliveryFeeMinor'] == 0 ? context.t('cart.free') : m(o['deliveryFeeMinor'])),
                if ((o['taxMinor'] as int) > 0) row('${o['taxLabel']}${o['taxInclusive'] == true ? ' (incl.)' : ''}', m(o['taxMinor'])),
                row(context.t('cart.total'), m(o['totalMinor']), bold: true),
                if ((o['refundedMinor'] as int) > 0) row(context.t('payment.status.REFUNDED'), m(o['refundedMinor'])),
                const SizedBox(height: 6),
                Text('${context.t('order.payment_status')}: ${context.t(o['paymentMethod'] == 'cod' ? 'checkout.payment.cod' : 'checkout.payment.card')} · ${context.t('payment.status.${o['paymentStatus']}')}', style: TextStyle(color: cs.onSurfaceVariant)),
              ]),
            ),
          ),
          const SizedBox(height: 12),
          Card(
            child: ListTile(
              leading: Icon(Icons.location_on_outlined, color: cs.primary),
              title: Text(a['name'] ?? ''),
              subtitle: Text([a['line1'], a['line2'], a['area'], a['city'], a['phone']].where((x) => x != null && x.toString().isNotEmpty).join('\n')),
            ),
          ),
          const SizedBox(height: 16),
          if (o['pendingPayment'] != null) FilledButton.icon(onPressed: () => launchUrl(Uri.parse(o['pendingPayment']), mode: LaunchMode.externalApplication), icon: const Icon(Icons.credit_card_rounded), label: Text(context.t('payment.pay_now'))),
          const SizedBox(height: 8),
          FilledButton.tonalIcon(onPressed: _reorder, icon: const Icon(Icons.replay_rounded), label: Text(context.t('order.reorder'))),
          if (o['canCancel'] == true) ...[const SizedBox(height: 8), OutlinedButton(style: OutlinedButton.styleFrom(foregroundColor: cs.error), onPressed: _cancel, child: Text(context.t('order.cancel')))],
        ]),
      ),
    );
  }
}

class _TimelineRow extends StatelessWidget {
  const _TimelineRow({required this.label, this.at, required this.done, required this.current, required this.last});
  final String label;
  final String? at;
  final bool done, current, last;
  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final c = done ? cs.primary : cs.outlineVariant;
    return IntrinsicHeight(
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Column(children: [
          Container(width: 22, height: 22, decoration: BoxDecoration(shape: BoxShape.circle, color: done ? c : null, border: Border.all(color: c, width: 2)), child: done ? Icon(Icons.check_rounded, size: 14, color: cs.onPrimary) : null),
          if (!last) Expanded(child: Container(width: 2, color: c)),
        ]),
        const SizedBox(width: 12),
        Expanded(
          child: Padding(
            padding: const EdgeInsets.only(bottom: 14),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(label, style: TextStyle(fontWeight: current ? FontWeight.w800 : FontWeight.w500, color: done ? null : cs.onSurfaceVariant)),
              if (at != null) Text(at!, style: TextStyle(fontSize: 12, color: cs.onSurfaceVariant)),
            ]),
          ),
        ),
      ]),
    );
  }
}
