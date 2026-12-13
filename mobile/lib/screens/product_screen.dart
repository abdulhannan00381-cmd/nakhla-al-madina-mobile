import 'package:flutter_widget_from_html_core/flutter_widget_from_html_core.dart';
import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';
import '../core/api.dart';
import '../core/money.dart';
import '../core/state.dart';
import '../widgets/common.dart';
import 'auth_screens.dart';
import 'shell.dart';

class ProductScreen extends StatefulWidget {
  const ProductScreen({super.key, required this.slug});
  final String slug;
  @override
  State<ProductScreen> createState() => _ProductScreenState();
}

class _ProductScreenState extends State<ProductScreen> {
  Json? _p;
  List<Json> _related = [];
  String? _error;
  int? _variantId;
  int _qty = 1;
  int _img = 0;
  bool _fav = false;
  Json? _reviews;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final d = await api.get('/public/products/${widget.slug}', {'country': context.app.countryCode}) as Json;
      final p = (d['product'] as Map).cast<String, dynamic>();
      setState(() {
        _p = p;
        _related = (d['related'] as List).cast<Json>();
        _variantId = p['defaultVariantId'] as int?;
        _qty = (_variant?['minOrderQty'] as int?) ?? 1;
        _fav = p['isFavorite'] == true;
        _error = null;
      });
      api.get('/public/products/${widget.slug}/reviews').then((r) { if (mounted) setState(() => _reviews = r as Json); }).catchError((_) {});
    } catch (e) {
      setState(() => _error = e.toString());
    }
  }

  Json? get _variant => ((_p?['variants'] as List?) ?? []).cast<Json>().where((v) => v['id'] == _variantId).firstOrNull;

  Future<void> _toggleFav() async {
    if (!context.read<AuthState>().signedIn) {
      context.push(const SignInScreen());
      return;
    }
    final id = _p!['id'];
    await guard(context, () async {
      if (_fav) { await api.delete('/me/favorites/$id'); } else { await api.put('/me/favorites/$id'); }
      setState(() => _fav = !_fav);
      if (mounted) context.read<AuthState>().favoritesChanged();
    });
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    if (_p == null) {
      return Scaffold(appBar: AppBar(), body: _error != null ? ErrorRetry(message: _error!, onRetry: _load) : const Center(child: CircularProgressIndicator()));
    }
    final p = _p!;
    final images = ((p['images'] as List?) ?? []).cast<Json>();
    final variants = ((p['variants'] as List?) ?? []).cast<Json>();
    final v = _variant;
    final price = v?['price'] as Map?;
    final purchasable = v?['purchasable'] == true;
    final minQ = (v?['minOrderQty'] as int?) ?? 1;
    final maxQ = v?['maxOrderQty'] as int?;
    final tiers = ((v?['tiers'] as List?) ?? []).cast<Json>();
    final stockState = v?['stockState'] as String?;
    final details = <(String, String?)>[
      (context.t('product.variety'), p['variety']),
      (context.t('product.origin'), p['origin']),
      (context.t('product.weight'), p['weightText']),
      (context.t('product.packaging'), p['packagingText']),
    ].where((e) => (e.$2 ?? '').isNotEmpty).toList();
    final cart = context.watch<CartState>();
    return Scaffold(
      body: CustomScrollView(slivers: [
        SliverAppBar(
          expandedHeight: MediaQuery.sizeOf(context).width * 0.9,
          pinned: true,
          actions: [
            IconButton.filledTonal(tooltip: context.t(_fav ? 'product.favorite.remove' : 'product.favorite.add'), onPressed: _toggleFav, icon: Icon(_fav ? Icons.favorite_rounded : Icons.favorite_border_rounded, color: _fav ? Colors.red : null)),
            IconButton.filledTonal(onPressed: () => Shell.goTo(context, 3), icon: Badge(isLabelVisible: cart.count > 0, label: Text('${cart.count}'), child: const Icon(Icons.shopping_basket_outlined))),
            const SizedBox(width: 8),
          ],
          flexibleSpace: FlexibleSpaceBar(
            background: Container(
              color: cs.primary.withValues(alpha: 0.06),
              padding: const EdgeInsets.fromLTRB(24, 90, 24, 24),
              child: Column(children: [
                Expanded(
                  child: images.isEmpty
                      ? const NetImage(null)
                      : PageView.builder(itemCount: images.length, onPageChanged: (i) => setState(() => _img = i), itemBuilder: (_, i) => NetImage(images[i]['detail'], fit: BoxFit.contain)),
                ),
                if (images.length > 1) Row(mainAxisAlignment: MainAxisAlignment.center, children: List.generate(images.length, (i) => Container(margin: const EdgeInsets.all(3), width: 7, height: 7, decoration: BoxDecoration(shape: BoxShape.circle, color: i == _img ? cs.primary : cs.outlineVariant)))),
              ]),
            ),
          ),
        ),
        SliverPadding(
          padding: const EdgeInsets.fromLTRB(20, 20, 20, 120),
          sliver: SliverList.list(children: [
            if (p['category'] != null) Text((p['category']['name'] as String).toUpperCase(), style: TextStyle(color: cs.primary, fontWeight: FontWeight.w700, letterSpacing: 1.1, fontSize: 12)),
            const SizedBox(height: 4),
            Text(p['name'], style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w800)),
            if (p['rating'] != null) Padding(padding: const EdgeInsets.only(top: 4), child: Row(children: [const Icon(Icons.star_rounded, color: Colors.amber, size: 20), Text(' ${p['rating']['average']} (${p['rating']['count']})')])),
            const SizedBox(height: 12),
            Row(children: [
              Expanded(child: PriceText(price, big: true)),
              _StockPill(state: stockState, qty: v?['stockQty'] as int?),
            ]),
            if ((p['shortDescription'] ?? '').toString().isNotEmpty) Padding(padding: const EdgeInsets.only(top: 12), child: Text(p['shortDescription'], style: TextStyle(color: cs.onSurfaceVariant, fontSize: 15, height: 1.4))),
            if (variants.length > 1) ...[
              const SizedBox(height: 18),
              Wrap(spacing: 8, runSpacing: 8, children: [
                for (final x in variants)
                  ChoiceChip(
                    label: Text([x['name'], x['price'] != null ? formatPrice(x['price']) : null].whereType<String>().join(' · ')),
                    selected: x['id'] == _variantId,
                    onSelected: (_) => setState(() { _variantId = x['id']; _qty = (x['minOrderQty'] as int?) ?? 1; }),
                  ),
              ]),
            ],
            if (tiers.isNotEmpty) ...[
              const SizedBox(height: 18),
              Card(
                color: cs.secondaryContainer.withValues(alpha: 0.5),
                child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(context.t('product.tier_pricing'), style: const TextStyle(fontWeight: FontWeight.w800)),
                    for (final t in tiers) Text(context.t('product.tier_row', {'count': t['minQty'], 'price': formatPrice(t['price'])})),
                  ]),
                ),
              ),
            ],
            if (minQ > 1) Padding(padding: const EdgeInsets.only(top: 10), child: Text(context.t('product.min_qty', {'count': minQ}), style: TextStyle(color: cs.onSurfaceVariant))),
            if (details.isNotEmpty) ...[
              const SizedBox(height: 18),
              Card(
                child: Column(children: [
                  for (final d in details) ListTile(dense: true, title: Text(d.$1, style: TextStyle(color: cs.onSurfaceVariant)), trailing: Text(d.$2!, style: const TextStyle(fontWeight: FontWeight.w600))),
                ]),
              ),
            ],
            if ((p['description'] ?? '').toString().trim().isNotEmpty) ...[
              const SizedBox(height: 20),
              Text(context.t('product.description'), style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800)),
              const SizedBox(height: 6),
              HtmlWidget(p['description'], textStyle: TextStyle(height: 1.5, color: cs.onSurface)),
            ],
            const SizedBox(height: 20),
            Text(context.t('product.reviews'), style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800)),
            const SizedBox(height: 6),
            if (_reviews == null || (_reviews!['items'] as List).isEmpty)
              Text(context.t('product.reviews.none'), style: TextStyle(color: cs.onSurfaceVariant))
            else
              for (final r in (_reviews!['items'] as List).cast<Json>())
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Row(children: [for (var i = 0; i < 5; i++) Icon(i < (r['rating'] as int) ? Icons.star_rounded : Icons.star_outline_rounded, size: 16, color: Colors.amber), const SizedBox(width: 8), Text(r['author'] ?? '', style: const TextStyle(fontSize: 13))]),
                  subtitle: Text([r['title'], r['body']].whereType<String>().join('\n')),
                ),
            if (_related.isNotEmpty) ...[
              SectionTitle(context.t('product.related')),
              SizedBox(
                height: 262,
                child: ListView.separated(scrollDirection: Axis.horizontal, itemCount: _related.length, separatorBuilder: (_, _) => const SizedBox(width: 12), itemBuilder: (_, i) => ProductCard(_related[i], width: 168)),
              ),
            ],
          ]),
        ),
      ]),
      bottomSheet: Material(
        elevation: 12,
        child: SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
            child: Row(children: [
              if (purchasable) QtyStepper(value: _qty, min: minQ, max: maxQ, onChanged: (n) => setState(() => _qty = n < minQ ? minQ : n)),
              const SizedBox(width: 12),
              Expanded(
                child: FilledButton.icon(
                  onPressed: !purchasable || cart.busy
                      ? null
                      : () => guard(context, () async {
                            await context.read<CartState>().add(_variantId!, _qty);
                            if (context.mounted) {
                              ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(context.t('product.added')), action: SnackBarAction(label: context.t('cart.bar.view'), onPressed: () => Shell.goTo(context, 3))));
                            }
                          }),
                  icon: const Icon(Icons.add_shopping_cart_rounded),
                  label: Text(purchasable ? '${context.t('product.add_to_cart')} · ${formatMoney(((price?['unitMinor'] as int?) ?? 0) * _qty, price?['currency'] ?? 'AED', price?['minorUnit'])}' : context.t(price == null ? 'product.not_available_country' : 'product.out_of_stock')),
                ),
              ),
            ]),
          ),
        ),
      ),
    );
  }
}

class _StockPill extends StatelessWidget {
  const _StockPill({this.state, this.qty});
  final String? state;
  final int? qty;
  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final (text, color) = switch (state) {
      'out_of_stock' => (context.t('product.out_of_stock'), cs.error),
      'backorder' => (context.t('product.backorder'), cs.tertiary),
      'low_stock' => (context.t('product.low_stock', {'count': qty ?? ''}), cs.secondary),
      _ => (context.t('product.in_stock'), cs.primary),
    };
    return Container(padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5), decoration: BoxDecoration(color: color.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(20)), child: Text(text, style: TextStyle(color: color, fontWeight: FontWeight.w700, fontSize: 12)));
  }
}
