import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';
import '../core/api.dart';
import '../core/state.dart';
import '../widgets/common.dart';
import 'auth_screens.dart';
import 'home_screen.dart';

class FavoritesScreen extends StatefulWidget {
  const FavoritesScreen({super.key});
  @override
  State<FavoritesScreen> createState() => _FavoritesScreenState();
}

class _FavoritesScreenState extends State<FavoritesScreen> {
  List<Json>? _items;
  String? _error;
  bool? _signedIn;
  int _version = -1;

  Future<void> _load() async {
    if (!context.read<AuthState>().signedIn) return;
    try {
      final d = await api.get('/me/favorites', {'country': context.app.countryCode}) as Json;
      if (mounted) setState(() { _items = (d['items'] as List).cast<Json>(); _error = null; });
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final auth = context.watch<AuthState>();
    if (auth.signedIn != _signedIn) { _signedIn = auth.signedIn; _items = null; _version = auth.favoritesVersion; _load(); }
    else if (auth.favoritesVersion != _version) { _version = auth.favoritesVersion; _load(); }
  }

  @override
  Widget build(BuildContext context) {
    final signedIn = context.watch<AuthState>().signedIn;
    return Scaffold(
      appBar: AppBar(title: Text(context.t('nav.favorites'))),
      body: !signedIn
          ? EmptyView(icon: Icons.favorite_outline_rounded, title: context.t('favorites.empty.title'), body: context.t('account.guest.body'), action: FilledButton(onPressed: () => context.push(const SignInScreen()), child: Text(context.t('auth.sign_in'))))
          : _items == null
              ? (_error != null ? ErrorRetry(message: _error!, onRetry: _load) : const Center(child: CircularProgressIndicator()))
              : RefreshIndicator(
                  onRefresh: _load,
                  child: _items!.isEmpty
                      ? ListView(children: [SizedBox(height: 480, child: EmptyView(icon: Icons.favorite_outline_rounded, title: context.t('favorites.empty.title'), body: context.t('favorites.empty.body')))])
                      : ProductGrid(products: _items!),
                ),
    );
  }
}
