import 'dart:async';
import 'package:material_ui/material_ui.dart';
import '../core/api.dart';
import '../core/state.dart';
import '../widgets/common.dart';
import 'home_screen.dart';

const _sorts = ['default', 'popularity', 'latest', 'price_asc', 'price_desc', 'title_asc', 'title_desc'];

/// Product listing for a category, a collection or a search, with sort and filters.
class ListingScreen extends StatefulWidget {
  const ListingScreen({super.key, required this.title, this.category, this.flag, this.search = false});
  final String title;
  final String? category, flag;
  final bool search;
  @override
  State<ListingScreen> createState() => _ListingScreenState();
}

class _ListingScreenState extends State<ListingScreen> {
  final _items = <Json>[];
  final _scroll = ScrollController();
  final _q = TextEditingController();
  Timer? _debounce;
  int _page = 1, _total = 0;
  bool _loading = false;
  String? _error;
  String _sort = 'default';
  bool _available = false, _onSale = false;
  String? _variety, _origin;
  List<String> _varieties = [], _origins = [];

  @override
  void initState() {
    super.initState();
    _scroll.addListener(() {
      if (_scroll.position.pixels > _scroll.position.maxScrollExtent - 400 && !_loading && _items.length < _total) _fetch();
    });
    if (!widget.search) _fetch(reset: true);
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _scroll.dispose();
    _q.dispose();
    super.dispose();
  }

  Future<void> _fetch({bool reset = false}) async {
    if (reset) { _page = 1; _items.clear(); _total = 0; }
    setState(() { _loading = true; _error = null; });
    try {
      final d = await api.get('/public/products', {
        'q': _q.text.trim().isEmpty ? null : _q.text.trim(),
        'category': widget.category,
        'flag': widget.flag,
        'sort': _sort,
        'available': _available ? 'true' : null,
        'onSale': _onSale ? 'true' : null,
        'variety': _variety,
        'origin': _origin,
        'page': _page,
        'pageSize': 20,
        'country': context.app.countryCode,
      }) as Json;
      _items.addAll((d['items'] as List).cast<Json>());
      _total = d['total'] as int;
      _page++;
      final f = d['facets'] as Map?;
      _varieties = ((f?['varieties'] as List?) ?? []).cast<String>();
      _origins = ((f?['origins'] as List?) ?? []).cast<String>();
    } catch (e) {
      _error = e.toString();
    }
    if (mounted) setState(() => _loading = false);
  }

  void _openSort() {
    showModalBottomSheet(
      context: context,
      showDragHandle: true,
      builder: (_) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          for (final s in _sorts)
            ListTile(
              title: Text(context.t('listing.sort.$s')),
              trailing: s == _sort ? Icon(Icons.check_rounded, color: Theme.of(context).colorScheme.primary) : null,
              onTap: () { Navigator.pop(context); _sort = s; _fetch(reset: true); },
            ),
        ]),
      ),
    );
  }

  void _openFilter() {
    showModalBottomSheet(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (_) => StatefulBuilder(
        builder: (ctx, set) => SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(context.t('listing.filter'), style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
              SwitchListTile(contentPadding: EdgeInsets.zero, title: Text(context.t('listing.filter.available')), value: _available, onChanged: (v) => set(() => _available = v)),
              SwitchListTile(contentPadding: EdgeInsets.zero, title: Text(context.t('listing.filter.on_sale')), value: _onSale, onChanged: (v) => set(() => _onSale = v)),
              if (_varieties.isNotEmpty) ...[
                Text(context.t('product.variety'), style: const TextStyle(fontWeight: FontWeight.w700)),
                Wrap(spacing: 8, children: [for (final v in _varieties) ChoiceChip(label: Text(v), selected: _variety == v, onSelected: (s) => set(() => _variety = s ? v : null))]),
              ],
              if (_origins.isNotEmpty) ...[
                const SizedBox(height: 8),
                Text(context.t('product.origin'), style: const TextStyle(fontWeight: FontWeight.w700)),
                Wrap(spacing: 8, children: [for (final v in _origins) ChoiceChip(label: Text(v), selected: _origin == v, onSelected: (s) => set(() => _origin = s ? v : null))]),
              ],
              const SizedBox(height: 16),
              Row(children: [
                Expanded(child: OutlinedButton(onPressed: () => set(() { _available = false; _onSale = false; _variety = null; _origin = null; }), child: Text(context.t('listing.filter.reset')))),
                const SizedBox(width: 12),
                Expanded(child: FilledButton(onPressed: () { Navigator.pop(ctx); _fetch(reset: true); }, child: Text(context.t('listing.filter.apply')))),
              ]),
            ]),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final filters = [_available, _onSale, _variety != null, _origin != null].where((x) => x).length;
    final searchEmpty = widget.search && _q.text.trim().isEmpty;
    return Scaffold(
      appBar: AppBar(
        title: widget.search
            ? TextField(
                controller: _q,
                autofocus: true,
                textInputAction: TextInputAction.search,
                decoration: InputDecoration(hintText: context.t('home.search_hint'), contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10), suffixIcon: _q.text.isEmpty ? null : IconButton(onPressed: () { _q.clear(); setState(() => _items.clear()); }, icon: const Icon(Icons.close_rounded))),
                onChanged: (_) {
                  _debounce?.cancel();
                  _debounce = Timer(const Duration(milliseconds: 350), () => _q.text.trim().length >= 2 ? _fetch(reset: true) : setState(() => _items.clear()));
                },
                onSubmitted: (_) => _fetch(reset: true),
              )
            : Text(widget.title.isEmpty ? context.t('search.title') : widget.title),
      ),
      body: Column(children: [
        if (!searchEmpty)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 4),
            child: Row(children: [
              Expanded(child: Text(context.t('listing.results', {'count': _total}), style: TextStyle(color: cs.onSurfaceVariant))),
              ActionChip(avatar: const Icon(Icons.swap_vert_rounded, size: 18), label: Text(context.t('listing.sort')), onPressed: _openSort),
              const SizedBox(width: 8),
              ActionChip(avatar: Badge(isLabelVisible: filters > 0, label: Text('$filters'), child: const Icon(Icons.tune_rounded, size: 18)), label: Text(context.t('listing.filter')), onPressed: _openFilter),
            ]),
          ),
        Expanded(
          child: searchEmpty
              ? EmptyView(icon: Icons.search_rounded, title: context.t('search.title'), body: context.t('home.search_hint'))
              : _error != null && _items.isEmpty
                  ? ErrorRetry(message: _error!, onRetry: () => _fetch(reset: true))
                  : _items.isEmpty && _loading
                      ? const Center(child: CircularProgressIndicator())
                      : _items.isEmpty
                          ? EmptyView(icon: Icons.inventory_2_outlined, title: widget.search ? context.t('search.empty.title', {'query': _q.text.trim()}) : context.t('listing.empty.title'), body: context.t(widget.search ? 'search.empty.body' : 'listing.empty.body'))
                          : RefreshIndicator(onRefresh: () => _fetch(reset: true), child: ProductGrid(products: _items, controller: _scroll)),
        ),
      ]),
    );
  }
}
