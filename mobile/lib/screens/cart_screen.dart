import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';
import '../core/money.dart';
import '../core/state.dart';
import '../widgets/common.dart';
import 'auth_screens.dart';
import 'checkout_screen.dart';
import 'product_screen.dart';
import 'shell.dart';

class CartScreen extends StatefulWidget {
  const CartScreen({super.key});
  @override
  State<CartScreen> createState() => _CartScreenState();
}

class _CartScreenState extends State<CartScreen> {
  final _code = TextEditingController();

  @override
  Widget build(BuildContext context) {
    final cartState = context.watch<CartState>();
    final cart = cartState.cart;
    final cs = Theme.of(context).colorScheme;
    final items = cartState.items;
    return Scaffold(
      appBar: AppBar(title: Text(context.t('cart.title'))),
      body: cart == null
          ? ErrorRetry(message: context.t('error.offline.body'), onRetry: () => guard(context, cartState.load))
          : items.isEmpty
              ? EmptyView(icon: Icons.shopping_basket_outlined, title: context.t('cart.empty.title'), body: context.t('cart.empty.body'), action: FilledButton(onPressed: () => Shell.goTo(context, 0), child: Text(context.t('cart.empty.cta'))))
              : RefreshIndicator(
                  onRefresh: cartState.load,
                  child: ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 24), children: [
                    for (final it in items) _CartLine(it: it, currency: cart['currency'], minorUnit: cart['minorUnit']),
                    const SizedBox(height: 12),
                    _coupon(context, cart),
                    const SizedBox(height: 12),
                    _Totals(cart: cart),
                    const SizedBox(height: 16),
                    FilledButton(
                      onPressed: cart['hasProblems'] == true || cart['totals']['meetsMinimum'] != true
                          ? null
                          : () {
                              if (!context.read<AuthState>().signedIn) {
                                context.toast(context.t('checkout.sign_in_required'));
                                context.push(const SignInScreen(thenCheckout: true));
                              } else {
                                context.push(const CheckoutScreen());
                              }
                            },
                      child: Text('${context.t('cart.checkout')} · ${formatMoney(cart['totals']['totalMinor'], cart['currency'], cart['minorUnit'])}'),
                    ),
                    if (cart['totals']['meetsMinimum'] != true)
                      Padding(padding: const EdgeInsets.only(top: 8), child: Text(context.t('cart.min_order', {'amount': formatMoney(cart['totals']['minOrderMinor'], cart['currency'], cart['minorUnit'])}), textAlign: TextAlign.center, style: TextStyle(color: cs.error))),
                    TextButton(onPressed: () => Shell.goTo(context, 0), child: Text(context.t('cart.continue_shopping'))),
                  ]),
                ),
    );
  }

  Widget _coupon(BuildContext context, Json cart) {
    final cs = Theme.of(context).colorScheme;
    final code = cart['couponCode'] as String?;
    if (code != null && cart['totals']['couponApplied'] == true) {
      return Card(
        color: cs.primary.withValues(alpha: 0.08),
        child: ListTile(
          leading: Icon(Icons.local_offer_rounded, color: cs.primary),
          title: Text(context.t('cart.coupon.applied', {'code': code}), style: const TextStyle(fontWeight: FontWeight.w700)),
          trailing: TextButton(onPressed: () => guard(context, context.read<CartState>().removeCoupon), child: Text(context.t('cart.coupon.remove'))),
        ),
      );
    }
    return Row(children: [
      Expanded(child: TextField(controller: _code, textCapitalization: TextCapitalization.characters, decoration: InputDecoration(prefixIcon: const Icon(Icons.local_offer_outlined), hintText: context.t('cart.coupon.placeholder')))),
      const SizedBox(width: 8),
      FilledButton.tonal(
        onPressed: () async {
          final c = _code.text.trim();
          if (c.length < 2) return;
          if (await guard(context, () => context.read<CartState>().applyCoupon(c))) _code.clear();
        },
        child: Text(context.t('cart.coupon.apply')),
      ),
    ]);
  }
}

class _CartLine extends StatelessWidget {
  const _CartLine({required this.it, required this.currency, this.minorUnit});
  final Json it;
  final String currency;
  final int? minorUnit;
  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final problems = (it['problems'] as List).cast<String>();
    final cart = context.read<CartState>();
    final count = switch (problems.firstOrNull) { 'INSUFFICIENT_STOCK' => it['availableQty'], 'BELOW_MIN_QTY' => it['minOrderQty'], 'ABOVE_MAX_QTY' => it['maxOrderQty'], _ => '' };
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Card(
        child: Padding(
          padding: const EdgeInsets.all(10),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            InkWell(onTap: () => context.push(ProductScreen(slug: it['productSlug'])), child: SizedBox(width: 78, height: 78, child: NetImage((it['image'] as Map?)?['thumb']))),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(it['name'], style: const TextStyle(fontWeight: FontWeight.w700)),
                if (it['variantName'] != null) Text(it['variantName'], style: TextStyle(color: cs.onSurfaceVariant, fontSize: 12)),
                if (it['unitPrice'] != null) Text(formatPrice(it['unitPrice']), style: TextStyle(color: cs.onSurfaceVariant, fontSize: 13)),
                if (problems.isNotEmpty) Text(context.t('cart.item_problem.${problems.first}', {'count': count}), style: TextStyle(color: cs.error, fontSize: 12, fontWeight: FontWeight.w600)),
                const SizedBox(height: 6),
                Row(children: [
                  QtyStepper(value: it['quantity'], min: it['minOrderQty'] ?? 1, max: it['maxOrderQty'], onChanged: (n) => guard(context, () => cart.setQty(it['variantId'], n < (it['minOrderQty'] ?? 1) ? 0 : n))),
                  const Spacer(),
                  Text(formatMoney(it['lineTotalMinor'], currency, minorUnit), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
                ]),
              ]),
            ),
          ]),
        ),
      ),
    );
  }
}

class _Totals extends StatelessWidget {
  const _Totals({required this.cart});
  final Json cart;
  @override
  Widget build(BuildContext context) {
    final t = cart['totals'] as Map;
    final cs = Theme.of(context).colorScheme;
    String m(num v) => formatMoney(v, cart['currency'], cart['minorUnit']);
    Widget row(String label, String value, {bool bold = false, Color? color}) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 3),
          child: Row(children: [Expanded(child: Text(label, style: TextStyle(fontWeight: bold ? FontWeight.w800 : null, fontSize: bold ? 17 : null))), Text(value, style: TextStyle(fontWeight: bold ? FontWeight.w800 : FontWeight.w600, fontSize: bold ? 17 : null, color: color))]),
        );
    final remaining = t['freeDeliveryRemainingMinor'] as int?;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(children: [
          if (remaining != null && remaining > 0)
            Container(
              width: double.infinity,
              margin: const EdgeInsets.only(bottom: 10),
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(color: cs.primary.withValues(alpha: 0.08), borderRadius: BorderRadius.circular(10)),
              child: Text(context.t('cart.free_delivery_remaining', {'amount': m(remaining)}), style: TextStyle(color: cs.primary, fontWeight: FontWeight.w600)),
            ),
          row(context.t('cart.subtotal'), m(t['subtotalMinor'])),
          if ((t['discountMinor'] as int) > 0) row(context.t('cart.discount'), '- ${m(t['discountMinor'])}', color: cs.primary),
          row(context.t('cart.delivery_fee'), t['freeDelivery'] == true || t['deliveryFeeMinor'] == 0 ? context.t('cart.free') : m(t['deliveryFeeMinor'])),
          if ((t['taxMinor'] as int) > 0 && cart['taxInclusive'] != true) row('${cart['taxLabel']}', m(t['taxMinor'])),
          const Divider(height: 20),
          row(context.t('cart.total'), m(t['totalMinor']), bold: true),
          if ((t['taxMinor'] as int) > 0 && cart['taxInclusive'] == true) Align(alignment: Alignment.centerRight, child: Text(context.t('cart.tax_included', {'label': cart['taxLabel'], 'amount': m(t['taxMinor'])}), style: TextStyle(fontSize: 12, color: cs.onSurfaceVariant))),
        ]),
      ),
    );
  }
}

class CartTotals extends _Totals {
  const CartTotals({required super.cart});
}
