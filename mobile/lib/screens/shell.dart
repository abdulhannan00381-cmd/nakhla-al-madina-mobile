import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';
import '../core/state.dart';
import 'home_screen.dart';
import 'categories_screen.dart';
import 'favorites_screen.dart';
import 'cart_screen.dart';
import 'account_screen.dart';

class Shell extends StatefulWidget {
  const Shell({super.key});
  static void goTo(BuildContext context, int tab) => context.findAncestorStateOfType<_ShellState>()?.go(tab);
  @override
  State<Shell> createState() => _ShellState();
}

class _ShellState extends State<Shell> {
  int _tab = 0;
  void go(int t) {
    Navigator.of(context).popUntil((r) => r.isFirst);
    setState(() => _tab = t);
  }

  @override
  Widget build(BuildContext context) {
    final app = context.watch<AppState>();
    final count = context.watch<CartState>().count;
    return Scaffold(
      body: IndexedStack(index: _tab, children: const [HomeScreen(), CategoriesScreen(), FavoritesScreen(), CartScreen(), AccountScreen()]),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tab,
        onDestinationSelected: (i) => setState(() => _tab = i),
        destinations: [
          NavigationDestination(icon: const Icon(Icons.home_outlined), selectedIcon: const Icon(Icons.home_rounded), label: app.t('nav.home')),
          NavigationDestination(icon: const Icon(Icons.grid_view_outlined), selectedIcon: const Icon(Icons.grid_view_rounded), label: app.t('nav.categories')),
          NavigationDestination(icon: const Icon(Icons.favorite_outline_rounded), selectedIcon: const Icon(Icons.favorite_rounded), label: app.t('nav.favorites')),
          NavigationDestination(
            icon: Badge(isLabelVisible: count > 0, label: Text('$count'), child: const Icon(Icons.shopping_basket_outlined)),
            selectedIcon: Badge(isLabelVisible: count > 0, label: Text('$count'), child: const Icon(Icons.shopping_basket_rounded)),
            label: app.t('nav.cart'),
          ),
          NavigationDestination(icon: const Icon(Icons.person_outline_rounded), selectedIcon: const Icon(Icons.person_rounded), label: app.t('nav.account')),
        ],
      ),
    );
  }
}
