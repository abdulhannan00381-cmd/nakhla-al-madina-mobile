import 'package:cached_network_image/cached_network_image.dart';
import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';
import '../core/api.dart';
import '../core/config.dart';
import '../core/money.dart';
import '../core/state.dart';
import '../screens/product_screen.dart';

extension Ctx on BuildContext {
  AppState get app => read<AppState>();
  String t(String key, [Map<String, Object?> p = const {}]) => read<AppState>().t(key, p);
  void toast(String msg) => ScaffoldMessenger.of(this)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(msg)));
  Future<T?> push<T>(Widget page) => Navigator.of(this).push<T>(MaterialPageRoute(builder: (_) => page));
}

/// Runs an action, showing the server's message if it fails.
Future<bool> guard(BuildContext context, Future<void> Function() f) async {
  try {
    await f();
    return true;
  } on ApiError catch (e) {
    if (context.mounted) context.toast(e.message);
  } catch (_) {
    if (context.mounted) context.toast(context.t('error.generic.body'));
  }
  return false;
}

class NetImage extends StatelessWidget {
  const NetImage(this.url, {super.key, this.fit = BoxFit.cover, this.radius = 12});
  final String? url;
  final BoxFit fit;
  final double radius;
  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final ph = Container(color: cs.primary.withValues(alpha: 0.08), child: Icon(Icons.eco_rounded, color: cs.primary.withValues(alpha: 0.4), size: 36));
    final u = mediaUrl(url);
    return ClipRRect(
      borderRadius: BorderRadius.circular(radius),
      child: u.isEmpty ? ph : CachedNetworkImage(imageUrl: u, fit: fit, placeholder: (_, _) => ph, errorWidget: (_, _, _) => ph),
    );
  }
}

class EmptyView extends StatelessWidget {
  const EmptyView({super.key, required this.icon, required this.title, this.body, this.action});
  final IconData icon;
  final String title;
  final String? body;
  final Widget? action;
  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(32),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Container(padding: const EdgeInsets.all(22), decoration: BoxDecoration(color: cs.primary.withValues(alpha: 0.1), shape: BoxShape.circle), child: Icon(icon, size: 44, color: cs.primary)),
          const SizedBox(height: 18),
          Text(title, textAlign: TextAlign.center, style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w700)),
          if (body != null) ...[const SizedBox(height: 8), Text(body!, textAlign: TextAlign.center, style: TextStyle(color: cs.onSurfaceVariant))],
          if (action != null) ...[const SizedBox(height: 20), action!],
        ]),
      ),
    );
  }
}

class ErrorRetry extends StatelessWidget {
  const ErrorRetry({super.key, required this.message, required this.onRetry});
  final String message;
  final VoidCallback onRetry;
  @override
  Widget build(BuildContext context) => EmptyView(
        icon: Icons.cloud_off_rounded,
        title: context.t('error.generic.title'),
        body: message,
        action: FilledButton.tonal(onPressed: onRetry, child: Text(context.t('common.retry'))),
      );
}

class SectionTitle extends StatelessWidget {
  const SectionTitle(this.title, {super.key, this.subtitle, this.onSeeAll});
  final String title;
  final String? subtitle;
  final VoidCallback? onSeeAll;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.fromLTRB(16, 22, 8, 10),
        child: Row(children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(title, style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
              if (subtitle != null && subtitle!.isNotEmpty) Text(subtitle!, style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)),
            ]),
          ),
          if (onSeeAll != null) TextButton(onPressed: onSeeAll, child: Text(context.t('common.see_all'))),
        ]),
      );
}

class PriceText extends StatelessWidget {
  const PriceText(this.price, {super.key, this.big = false});
  final Map? price;
  final bool big;
  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    if (price == null) return Text(context.t('product.not_available_country'), style: TextStyle(color: cs.error, fontSize: 12));
    final style = (big ? Theme.of(context).textTheme.headlineSmall : Theme.of(context).textTheme.titleMedium)?.copyWith(fontWeight: FontWeight.w800, color: cs.primary);
    final compare = price!['compareAtMinor'];
    return Wrap(crossAxisAlignment: WrapCrossAlignment.center, spacing: 6, children: [
      Text(formatPrice(price), style: style),
      if (price!['onSale'] == true && compare != null)
        Text(formatMoney(compare, price!['currency'], price!['minorUnit']), style: TextStyle(decoration: TextDecoration.lineThrough, color: cs.onSurfaceVariant, fontSize: big ? 15 : 12)),
    ]);
  }
}

/// Product tile used in rails and grids. Adds the default variant to the cart.
class ProductCard extends StatelessWidget {
  const ProductCard(this.p, {super.key, this.width});
  final Json p;
  final double? width;
  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final images = (p['images'] as List?) ?? [];
    final img = images.isNotEmpty ? images.first['card'] as String? : null;
    final purchasable = p['purchasable'] == true;
    final cart = context.watch<CartState>();
    final vid = p['defaultVariantId'] as int?;
    final inCart = vid == null ? 0 : cart.quantityOf(vid);
    return SizedBox(
      width: width,
      child: Card(
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: () => context.push(ProductScreen(slug: p['slug'])),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            AspectRatio(
              aspectRatio: 1,
              child: Stack(fit: StackFit.expand, children: [
                Padding(padding: const EdgeInsets.all(8), child: NetImage(img, radius: 10)),
                if (p['price']?['onSale'] == true) Positioned(top: 12, left: 12, child: _Badge(context.t('listing.filter.on_sale'), cs.secondary, cs.onSecondary)),
              ]),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 2, 12, 0),
              child: Text(p['name'] ?? '', maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w600, height: 1.25)),
            ),
            const Spacer(),
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 4, 6, 8),
              child: Row(children: [
                Expanded(child: PriceText(p['price'])),
                if (purchasable && vid != null)
                  inCart > 0
                      ? Container(
                          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                          decoration: BoxDecoration(color: cs.primary.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(20)),
                          child: Text('×$inCart', style: TextStyle(fontWeight: FontWeight.w800, color: cs.primary)),
                        )
                      : IconButton.filled(
                          tooltip: context.t('product.add_to_cart'),
                          visualDensity: VisualDensity.compact,
                          onPressed: cart.busy ? null : () => guard(context, () async {
                                final min = ((p['variants'] as List?)?.firstWhere((v) => v['id'] == vid, orElse: () => null)?['minOrderQty'] as int?) ?? 1;
                                await context.read<CartState>().add(vid, min);
                                if (context.mounted) context.toast(context.t('product.added'));
                              }),
                          icon: const Icon(Icons.add_rounded),
                        )
                else if (!purchasable)
                  Text(context.t('product.out_of_stock'), style: TextStyle(color: cs.error, fontSize: 12)),
              ]),
            ),
          ]),
        ),
      ),
    );
  }
}

class _Badge extends StatelessWidget {
  const _Badge(this.text, this.bg, this.fg);
  final String text;
  final Color bg, fg;
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(8)),
        child: Text(text, style: TextStyle(color: fg, fontSize: 11, fontWeight: FontWeight.w700)),
      );
}

class QtyStepper extends StatelessWidget {
  const QtyStepper({super.key, required this.value, required this.onChanged, this.min = 1, this.max});
  final int value, min;
  final int? max;
  final ValueChanged<int> onChanged;
  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Container(
      decoration: BoxDecoration(border: Border.all(color: cs.outlineVariant), borderRadius: BorderRadius.circular(24)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        IconButton(visualDensity: VisualDensity.compact, onPressed: () => onChanged(value - 1), icon: Icon(value <= min ? Icons.delete_outline_rounded : Icons.remove_rounded, size: 20)),
        Text('$value', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
        IconButton(visualDensity: VisualDensity.compact, onPressed: max != null && value >= max! ? null : () => onChanged(value + 1), icon: const Icon(Icons.add_rounded, size: 20)),
      ]),
    );
  }
}

String orderStatusText(BuildContext c, String s) => c.t('order.status.$s');

Color statusColor(BuildContext c, String s) {
  final cs = Theme.of(c).colorScheme;
  return switch (s) { 'DELIVERED' => cs.primary, 'CANCELLED' => cs.error, 'RECEIVED' => cs.secondary, _ => cs.tertiary };
}
