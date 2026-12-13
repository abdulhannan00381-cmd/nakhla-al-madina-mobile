import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';
import '../core/state.dart';
import '../widgets/common.dart';
import 'listing_screen.dart';

class CategoriesScreen extends StatelessWidget {
  const CategoriesScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final app = context.watch<AppState>();
    final cs = Theme.of(context).colorScheme;
    final top = app.categories.where((c) => c['parentId'] == null).toList();
    return Scaffold(
      appBar: AppBar(title: Text(app.t('nav.categories')), actions: [IconButton(onPressed: () => context.push(const ListingScreen(title: '', search: true)), icon: const Icon(Icons.search_rounded))]),
      body: RefreshIndicator(
        onRefresh: app.load,
        child: top.isEmpty
            ? ListView(children: [SizedBox(height: 420, child: EmptyView(icon: Icons.grid_view_rounded, title: app.t('listing.empty.title')))])
            : ListView.separated(
                padding: const EdgeInsets.all(16),
                itemCount: top.length,
                separatorBuilder: (_, _) => const SizedBox(height: 12),
                itemBuilder: (_, i) {
                  final c = top[i];
                  final avocado = c['systemKey'] == 'avocado';
                  final img = (c['image'] as Map?)?['card'] as String?;
                  return Card(
                    clipBehavior: Clip.antiAlias,
                    color: avocado ? cs.primary.withValues(alpha: 0.12) : null,
                    child: InkWell(
                      onTap: () => context.push(ListingScreen(title: c['name'], category: c['slug'])),
                      child: Padding(
                        padding: const EdgeInsets.all(14),
                        child: Row(children: [
                          SizedBox(width: 64, height: 64, child: img != null ? NetImage(img) : Container(decoration: BoxDecoration(color: cs.primary.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(14)), child: Icon(avocado ? Icons.eco_rounded : Icons.local_grocery_store_rounded, color: cs.primary, size: 30))),
                          const SizedBox(width: 14),
                          Expanded(
                            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                              Text(c['name'], style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
                              if ((c['description'] ?? '').toString().isNotEmpty) Text(c['description'], style: TextStyle(color: cs.onSurfaceVariant)),
                              Text(app.t('listing.results', {'count': c['productCount']}), style: TextStyle(color: cs.onSurfaceVariant, fontSize: 12)),
                            ]),
                          ),
                          const Icon(Icons.chevron_right_rounded),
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
