import 'dart:async';
import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/api.dart';
import '../core/state.dart';
import '../widgets/common.dart';
import 'listing_screen.dart';
import 'product_screen.dart';

/// Opens what a banner or announcement links to.
void openLink(BuildContext context, String? type, String? value) {
  if (value == null || value.isEmpty) return;
  switch (type) {
    case 'PRODUCT':
      context.push(ProductScreen(slug: value));
    case 'CATEGORY':
      final cat = context.app.categories.where((c) => c['slug'] == value).firstOrNull;
      context.push(ListingScreen(title: cat?['name'] ?? '', category: value));
    case 'COLLECTION':
      context.push(ListingScreen(title: '', flag: value == 'avocado' ? 'avocado' : value));
    case 'URL':
      final u = Uri.tryParse(value);
      if (u != null && u.scheme == 'https') launchUrl(u, mode: LaunchMode.externalApplication);
  }
}

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});
  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  List<Json>? _sections;
  String? _error;
  bool? _signedIn;

  Future<void> _load() async {
    try {
      final d = await api.get('/public/home', {'country': context.app.countryCode}) as Json;
      if (mounted) setState(() { _sections = (d['sections'] as List).cast<Json>(); _error = null; });
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final s = context.watch<AuthState>().signedIn;
    if (s != _signedIn) { _signedIn = s; _load(); }
  }

  @override
  Widget build(BuildContext context) {
    final app = context.watch<AppState>();
    final cs = Theme.of(context).colorScheme;
    final ann = app.brand['announcement'] as Map?;
    return Scaffold(
      body: RefreshIndicator(
        onRefresh: () async { await app.load(); await _load(); },
        child: CustomScrollView(slivers: [
          SliverAppBar(
            pinned: true,
            toolbarHeight: 64,
            titleSpacing: 16,
            title: Row(children: [
              ClipRRect(borderRadius: BorderRadius.circular(10), child: Image.asset('assets/logo.webp', width: 40, height: 40)),
              const SizedBox(width: 10),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(app.appName, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 18)),
                  InkWell(
                    onTap: () => _chooseCountry(context),
                    child: Row(mainAxisSize: MainAxisSize.min, children: [
                      Icon(Icons.location_on_rounded, size: 14, color: cs.primary),
                      Text(' ${app.t('home.deliver_to')} ${app.country?['name'] ?? ''}', style: TextStyle(fontSize: 12, color: cs.onSurfaceVariant)),
                      Icon(Icons.expand_more_rounded, size: 16, color: cs.onSurfaceVariant),
                    ]),
                  ),
                ]),
              ),
            ]),
            bottom: PreferredSize(
              preferredSize: const Size.fromHeight(64),
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
                child: InkWell(
                  borderRadius: BorderRadius.circular(14),
                  onTap: () => context.push(const ListingScreen(title: '', search: true)),
                  child: InputDecorator(
                    decoration: InputDecoration(prefixIcon: const Icon(Icons.search_rounded), hintText: app.t('home.search_hint'), contentPadding: const EdgeInsets.symmetric(vertical: 12)),
                    isEmpty: true,
                    child: const SizedBox.shrink(),
                  ),
                ),
              ),
            ),
          ),
          if (ann?['enabled'] == true && (ann?['text'] ?? '').toString().isNotEmpty)
            SliverToBoxAdapter(
              child: Material(
                color: cs.secondaryContainer,
                child: InkWell(
                  onTap: () => openLink(context, ann['linkType'], ann['linkValue']),
                  child: Padding(padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10), child: Row(children: [Icon(Icons.campaign_rounded, color: cs.onSecondaryContainer, size: 20), const SizedBox(width: 8), Expanded(child: Text(ann!['text'], style: TextStyle(color: cs.onSecondaryContainer, fontWeight: FontWeight.w600)))])),
                ),
              ),
            ),
          if (_sections == null && _error == null) const SliverFillRemaining(child: Center(child: CircularProgressIndicator())),
          if (_error != null && _sections == null) SliverFillRemaining(child: ErrorRetry(message: _error!, onRetry: _load)),
          if (_sections != null && _sections!.isEmpty) SliverFillRemaining(child: EmptyView(icon: Icons.storefront_rounded, title: app.t('listing.empty.title'), body: app.t('listing.empty.body'))),
          for (final s in _sections ?? <Json>[]) SliverToBoxAdapter(child: _section(context, s)),
          const SliverToBoxAdapter(child: SizedBox(height: 24)),
        ]),
      ),
    );
  }

  void _chooseCountry(BuildContext context) {
    final app = context.app;
    showModalBottomSheet(
      context: context,
      showDragHandle: true,
      builder: (_) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Text(app.t('country.sheet.title'), style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700)),
          const SizedBox(height: 8),
          for (final c in app.countries)
            ListTile(
              title: Text(c['name']),
              subtitle: Text(app.t('country.sheet.prices_in', {'currency': c['currency']})),
              trailing: c['code'] == app.countryCode ? Icon(Icons.check_circle_rounded, color: Theme.of(context).colorScheme.primary) : null,
              onTap: () async {
                Navigator.pop(context);
                await app.setCountry(c['code']);
                if (context.mounted) await guard(context, () => context.read<CartState>().setCountry(c['code']));
                _load();
              },
            ),
        ]),
      ),
    );
  }

  Widget _section(BuildContext context, Json s) {
    final products = ((s['products'] as List?) ?? []).cast<Json>();
    final title = (s['title'] as String?) ?? '';
    final seeAll = s['seeAll'] as Map?;
    VoidCallback? onSeeAll;
    if (seeAll != null) {
      onSeeAll = () => context.push(ListingScreen(title: title, category: seeAll['type'] == 'category' ? seeAll['slug'] : null, flag: seeAll['type'] == 'flag' ? seeAll['value'] : null));
    }
    switch (s['type']) {
      case 'hero':
        return Padding(padding: const EdgeInsets.only(top: 12), child: BannerCarousel(banners: (s['banners'] as List).cast<Json>(), height: 180));
      case 'promo_banners':
        return Padding(padding: const EdgeInsets.only(top: 16), child: BannerCarousel(banners: (s['banners'] as List).cast<Json>(), height: 120));
      case 'categories':
        final cats = (s['categories'] as List).cast<Json>();
        return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          SectionTitle(title.isEmpty ? context.t('nav.categories') : title, subtitle: s['subtitle']),
          SizedBox(
            height: 112,
            child: ListView.separated(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              scrollDirection: Axis.horizontal,
              itemCount: cats.length,
              separatorBuilder: (_, _) => const SizedBox(width: 12),
              itemBuilder: (_, i) => CategoryChip(cats[i]),
            ),
          ),
        ]);
      case 'avocado_spotlight':
        return _AvocadoSpotlight(section: s, onSeeAll: onSeeAll);
      default:
        if (products.isEmpty) return const SizedBox.shrink();
        return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          SectionTitle(title, subtitle: s['subtitle'], onSeeAll: onSeeAll),
          if (s['layout'] == 'grid')
            ProductGrid(products: products, shrink: true)
          else
            SizedBox(
              height: 262,
              child: ListView.separated(
                padding: const EdgeInsets.symmetric(horizontal: 16),
                scrollDirection: Axis.horizontal,
                itemCount: products.length,
                separatorBuilder: (_, _) => const SizedBox(width: 12),
                itemBuilder: (_, i) => ProductCard(products[i], width: 168),
              ),
            ),
        ]);
    }
  }
}

class _AvocadoSpotlight extends StatelessWidget {
  const _AvocadoSpotlight({required this.section, this.onSeeAll});
  final Json section;
  final VoidCallback? onSeeAll;
  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final products = (section['products'] as List).cast<Json>();
    final banners = ((section['banners'] as List?) ?? []).cast<Json>();
    return Container(
      margin: const EdgeInsets.fromLTRB(16, 16, 16, 0),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(22),
        gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [cs.primary.withValues(alpha: 0.18), cs.primary.withValues(alpha: 0.04)]),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(18, 18, 18, 4),
          child: Row(children: [
            Icon(Icons.eco_rounded, color: cs.primary, size: 30),
            const SizedBox(width: 10),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(section['title'] ?? '', style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
                if ((section['subtitle'] ?? '').toString().isNotEmpty) Text(section['subtitle'], style: TextStyle(color: cs.onSurfaceVariant)),
              ]),
            ),
          ]),
        ),
        if (banners.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 10), child: BannerCarousel(banners: banners, height: 130)),
        SizedBox(
          height: 262,
          child: ListView.separated(
            padding: const EdgeInsets.all(14),
            scrollDirection: Axis.horizontal,
            itemCount: products.length,
            separatorBuilder: (_, _) => const SizedBox(width: 12),
            itemBuilder: (_, i) => ProductCard(products[i], width: 168),
          ),
        ),
        if (onSeeAll != null)
          Padding(padding: const EdgeInsets.fromLTRB(14, 0, 14, 14), child: FilledButton.tonalIcon(style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(46)), onPressed: onSeeAll, icon: const Icon(Icons.arrow_forward_rounded), label: Text(context.t('home.avocado_spotlight.cta')))),
      ]),
    );
  }
}

class CategoryChip extends StatelessWidget {
  const CategoryChip(this.c, {super.key});
  final Json c;
  static const _icons = {'avocado': Icons.eco_rounded, 'fruits': Icons.apple_rounded, 'vegetable': Icons.grass_rounded, 'egg': Icons.egg_rounded};
  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final img = (c['image'] as Map?)?['thumb'] as String?;
    final icon = _icons[c['systemKey']] ?? _icons[c['slug']] ?? Icons.local_grocery_store_rounded;
    return InkWell(
      borderRadius: BorderRadius.circular(16),
      onTap: () => context.push(ListingScreen(title: c['name'], category: c['slug'])),
      child: SizedBox(
        width: 84,
        child: Column(children: [
          Container(
            width: 72,
            height: 72,
            decoration: BoxDecoration(color: cs.primary.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(20)),
            child: img != null ? Padding(padding: const EdgeInsets.all(6), child: NetImage(img, radius: 14)) : Icon(icon, size: 34, color: cs.primary),
          ),
          const SizedBox(height: 6),
          Text(c['name'] ?? '', maxLines: 2, textAlign: TextAlign.center, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600)),
        ]),
      ),
    );
  }
}

class BannerCarousel extends StatefulWidget {
  const BannerCarousel({super.key, required this.banners, required this.height});
  final List<Json> banners;
  final double height;
  @override
  State<BannerCarousel> createState() => _BannerCarouselState();
}

class _BannerCarouselState extends State<BannerCarousel> {
  final _pc = PageController(viewportFraction: 0.92);
  int _i = 0;
  Timer? _timer;
  @override
  void initState() {
    super.initState();
    if (widget.banners.length > 1) {
      _timer = Timer.periodic(const Duration(seconds: 5), (_) {
        if (_pc.hasClients) _pc.animateToPage((_i + 1) % widget.banners.length, duration: const Duration(milliseconds: 450), curve: Curves.easeOut);
      });
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    _pc.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final dark = Theme.of(context).brightness == Brightness.dark;
    return Column(children: [
      SizedBox(
        height: widget.height,
        child: PageView.builder(
          controller: _pc,
          itemCount: widget.banners.length,
          onPageChanged: (i) => setState(() => _i = i),
          itemBuilder: (_, i) {
            final b = widget.banners[i];
            final img = ((dark ? b['imageDark'] : null) ?? b['image']) as Map?;
            return Padding(
              padding: const EdgeInsets.symmetric(horizontal: 4),
              child: InkWell(
                borderRadius: BorderRadius.circular(18),
                onTap: () => openLink(context, b['linkType'], b['linkValue']),
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(18),
                  child: Stack(fit: StackFit.expand, children: [
                    if (img != null) NetImage(img['detail'] ?? img['card'], radius: 0) else DecoratedBox(decoration: BoxDecoration(gradient: LinearGradient(colors: [cs.primary, Color.lerp(cs.primary, cs.secondary, 0.55)!]))),
                    DecoratedBox(decoration: BoxDecoration(gradient: LinearGradient(begin: Alignment.centerLeft, end: Alignment.centerRight, colors: [Colors.black.withValues(alpha: img != null ? 0.55 : 0), Colors.transparent]))),
                    Padding(
                      padding: const EdgeInsets.all(18),
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.center, children: [
                        Text(b['title'] ?? '', maxLines: 2, style: const TextStyle(color: Colors.white, fontSize: 20, fontWeight: FontWeight.w800)),
                        if ((b['subtitle'] ?? '').toString().isNotEmpty) Text(b['subtitle'], maxLines: 2, style: const TextStyle(color: Colors.white70)),
                        if ((b['buttonLabel'] ?? '').toString().isNotEmpty) ...[
                          const SizedBox(height: 10),
                          Container(padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 7), decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(20)), child: Text(b['buttonLabel'], style: const TextStyle(color: Colors.black87, fontWeight: FontWeight.w700))),
                        ],
                      ]),
                    ),
                  ]),
                ),
              ),
            );
          },
        ),
      ),
      if (widget.banners.length > 1)
        Padding(
          padding: const EdgeInsets.only(top: 8),
          child: Row(mainAxisAlignment: MainAxisAlignment.center, children: List.generate(widget.banners.length, (i) => AnimatedContainer(duration: const Duration(milliseconds: 250), margin: const EdgeInsets.all(3), width: i == _i ? 18 : 6, height: 6, decoration: BoxDecoration(color: i == _i ? cs.primary : cs.outlineVariant, borderRadius: BorderRadius.circular(3))))),
        ),
    ]);
  }
}

class ProductGrid extends StatelessWidget {
  const ProductGrid({super.key, required this.products, this.shrink = false, this.controller});
  final List<Json> products;
  final bool shrink;
  final ScrollController? controller;
  @override
  Widget build(BuildContext context) {
    final w = MediaQuery.sizeOf(context).width;
    return GridView.builder(
      controller: controller,
      shrinkWrap: shrink,
      physics: shrink ? const NeverScrollableScrollPhysics() : null,
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
      gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(crossAxisCount: w > 600 ? 3 : 2, mainAxisSpacing: 12, crossAxisSpacing: 12, mainAxisExtent: 262),
      itemCount: products.length,
      itemBuilder: (_, i) => ProductCard(products[i]),
    );
  }
}
