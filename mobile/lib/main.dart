import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';
import 'core/api.dart';
import 'core/state.dart';
import 'core/theme.dart';
import 'screens/shell.dart';
import 'screens/onboarding_screen.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final app = AppState();
  final auth = AuthState();
  final cart = CartState(app);
  api.onSessionExpired = auth.expired;
  runApp(MultiProvider(
    providers: [
      ChangeNotifierProvider.value(value: app),
      ChangeNotifierProvider.value(value: auth),
      ChangeNotifierProvider.value(value: cart),
    ],
    child: NakhlaApp(start: () async {
      await app.init();
      await auth.restore();
      try {
        await cart.load();
      } catch (_) {}
    }),
  ));
}

class NakhlaApp extends StatefulWidget {
  const NakhlaApp({super.key, required this.start});
  final Future<void> Function() start;
  @override
  State<NakhlaApp> createState() => _NakhlaAppState();
}

class _NakhlaAppState extends State<NakhlaApp> {
  late final Future<void> _ready = widget.start();
  @override
  Widget build(BuildContext context) {
    final app = context.watch<AppState>();
    return MaterialApp(
      title: 'Nakhla Al Madina',
      debugShowCheckedModeBanner: false,
      themeMode: app.themeMode,
      theme: buildTheme(app.accent(Brightness.light), Brightness.light),
      darkTheme: buildTheme(app.accent(Brightness.dark), Brightness.dark),
      home: FutureBuilder(
        future: _ready,
        builder: (context, snap) {
          if (snap.connectionState != ConnectionState.done) return const SplashView();
          return app.onboardingSeen ? const Shell() : const OnboardingScreen();
        },
      ),
    );
  }
}

class SplashView extends StatelessWidget {
  const SplashView({super.key});
  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Scaffold(
      body: Center(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          ClipRRect(borderRadius: BorderRadius.circular(28), child: Image.asset('assets/logo.webp', width: 132, height: 132)),
          const SizedBox(height: 28),
          SizedBox(width: 28, height: 28, child: CircularProgressIndicator(strokeWidth: 3, color: cs.primary)),
        ]),
      ),
    );
  }
}
