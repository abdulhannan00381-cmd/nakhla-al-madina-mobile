import 'dart:convert';
import 'dart:math';
import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart' show rootBundle;
import 'package:shared_preferences/shared_preferences.dart';
import 'api.dart';

typedef Json = Map<String, dynamic>;

/// Store-wide settings, texts, countries and categories from /public/bootstrap.
/// Everything the app shows comes from here, so the dashboard controls it.
class AppState extends ChangeNotifier {
  Json settings = {};
  Map<String, String> texts = {};
  List<Json> countries = [];
  List<Json> categories = [];
  List<Json> pages = [];
  String countryCode = 'AE';
  ThemeMode themeMode = ThemeMode.system;
  bool onboardingSeen = false;
  bool loaded = false;
  String? loadError;
  late SharedPreferences prefs;

  Future<void> init() async {
    prefs = await SharedPreferences.getInstance();
    onboardingSeen = prefs.getBool('onboarding_seen') ?? false;
    countryCode = prefs.getString('country') ?? 'AE';
    themeMode = ThemeMode.values.firstWhere((m) => m.name == prefs.getString('theme'), orElse: () => ThemeMode.system);
    // Bundled fallback texts so the UI is never blank before the first load.
    try {
      final raw = await rootBundle.loadString('assets/texts.en.json');
      texts = (jsonDecode(raw) as Map).map((k, v) => MapEntry(k.toString(), v.toString()));
    } catch (_) {}
    final cached = prefs.getString('bootstrap');
    if (cached != null) _apply(jsonDecode(cached) as Json);
    await load();
  }

  Future<void> load() async {
    try {
      final d = await api.get('/public/bootstrap', {'locale': 'en'}) as Json;
      await prefs.setString('bootstrap', jsonEncode(d));
      _apply(d);
      loadError = null;
    } catch (e) {
      loadError = e.toString();
    }
    loaded = true;
    notifyListeners();
  }

  void _apply(Json d) {
    settings = (d['settings'] as Map).cast<String, dynamic>();
    texts = {...texts, ...(d['texts'] as Map).map((k, v) => MapEntry(k.toString(), v.toString()))};
    countries = (d['countries'] as List).cast<Json>();
    categories = (d['categories'] as List).cast<Json>();
    pages = (d['pages'] as List).cast<Json>();
    if (countries.isNotEmpty && !countries.any((c) => c['code'] == countryCode)) countryCode = countries.first['code'];
    loaded = true;
  }

  /// Text by key with {placeholders}.
  String t(String key, [Map<String, Object?> params = const {}]) {
    var s = texts[key] ?? key;
    params.forEach((k, v) => s = s.replaceAll('{$k}', '$v'));
    return s;
  }

  Json get brand => (settings['brand'] as Map?)?.cast<String, dynamic>() ?? {};
  Json get contact => (settings['contact'] as Map?)?.cast<String, dynamic>() ?? {};
  Json get social => (settings['social'] as Map?)?.cast<String, dynamic>() ?? {};
  bool get cardAvailable => (settings['payments'] as Map?)?['cardAvailable'] == true;
  Json? get country => countries.where((c) => c['code'] == countryCode).firstOrNull;
  String get appName => (brand['appName'] as String?) ?? t('app.name');

  Color accent(Brightness b) {
    final c = (brand['accentColors'] as Map?)?[b == Brightness.dark ? 'dark' : 'light'] as String?;
    if (c == null) return b == Brightness.dark ? const Color(0xFFA8D07A) : const Color(0xFF3F6B22);
    return Color(int.parse(c.substring(1), radix: 16) | 0xFF000000);
  }

  Future<void> setCountry(String code) async {
    countryCode = code;
    await prefs.setString('country', code);
    notifyListeners();
  }

  Future<void> setTheme(ThemeMode m) async {
    themeMode = m;
    await prefs.setString('theme', m.name);
    notifyListeners();
  }

  Future<void> finishOnboarding() async {
    onboardingSeen = true;
    await prefs.setBool('onboarding_seen', true);
    notifyListeners();
  }
}

class AuthState extends ChangeNotifier {
  Json? customer;
  /// Bumped when favourites change so the Favourites tab reloads.
  int favoritesVersion = 0;
  void favoritesChanged() {
    favoritesVersion++;
    notifyListeners();
  }

  bool get signedIn => customer != null;

  Future<void> restore() async {
    if (await api.refreshToken() == null) return;
    if (await api.refresh()) {
      try {
        customer = await api.get('/me') as Json;
      } catch (_) {}
    }
    notifyListeners();
  }

  Future<String?> _finish(Json r) async {
    await api.saveSession(r['accessToken'], r['refreshToken']);
    customer = (r['customer'] as Map).cast<String, dynamic>();
    notifyListeners();
    return r['cartToken'] as String?;
  }

  Future<String?> login(String email, String password, String? guestCart) async =>
      _finish(await api.post('/auth/login', {'email': email, 'password': password, 'guestCartToken': ?guestCart}) as Json);

  Future<String?> register(String name, String email, String password, String? phone, String? guestCart) async => _finish(await api.post('/auth/register', {
        'name': name,
        'email': email,
        'password': password,
        if (phone != null && phone.isNotEmpty) 'phone': phone,
        'guestCartToken': ?guestCart,
      }) as Json);

  Future<void> logout() async {
    final rt = await api.refreshToken();
    try {
      await api.post('/auth/logout', {'refreshToken': ?rt});
    } catch (_) {}
    await api.clearSession();
    customer = null;
    notifyListeners();
  }

  void expired() {
    customer = null;
    notifyListeners();
  }

  Future<void> update(Json patch) async {
    customer = await api.patch('/me', patch) as Json;
    notifyListeners();
  }
}

class CartState extends ChangeNotifier {
  CartState(this.app);
  final AppState app;
  Json? cart;
  bool busy = false;
  String? get token => cart?['token'] as String? ?? app.prefs.getString('cart_token');
  int get count => (cart?['itemCount'] as int?) ?? 0;
  List<Json> get items => ((cart?['items'] as List?) ?? []).cast<Json>();

  int quantityOf(int variantId) => items.where((i) => i['variantId'] == variantId).fold(0, (s, i) => s + (i['quantity'] as int));

  Future<void> _set(Json c) async {
    cart = c;
    await app.prefs.setString('cart_token', c['token']);
    notifyListeners();
  }

  Future<void> load() async {
    final t = app.prefs.getString('cart_token');
    try {
      if (t != null) {
        await _set(await api.get('/cart/$t') as Json);
        return;
      }
    } on ApiError catch (e) {
      if (e.status != 404) rethrow;
    }
    await _set(await api.post('/cart', {'countryCode': app.countryCode}) as Json);
  }

  /// After sign-in the server returns the customer's cart (guest items merged).
  Future<void> adopt(String? token) async {
    if (token != null) await app.prefs.setString('cart_token', token);
    await load();
  }

  Future<void> reset() async {
    await app.prefs.remove('cart_token');
    cart = null;
    await load();
  }

  Future<T> _run<T>(Future<T> Function() f) async {
    busy = true;
    notifyListeners();
    try {
      return await f();
    } finally {
      busy = false;
      notifyListeners();
    }
  }

  Future<void> _ensure() async {
    if (cart == null) await load();
  }

  Future<void> add(int variantId, int qty) => _run(() async {
        await _ensure();
        await _set(await api.post('/cart/$token/items', {'variantId': variantId, 'quantity': qty, 'mode': 'add'}) as Json);
      });
  Future<void> setQty(int variantId, int qty) => _run(() async {
        await _ensure();
        await _set(qty <= 0 ? await api.delete('/cart/$token/items/$variantId') as Json : await api.patch('/cart/$token/items/$variantId', {'quantity': qty}) as Json);
      });
  Future<void> applyCoupon(String code) => _run(() async => _set(await api.post('/cart/$token/coupon', {'code': code}) as Json));
  Future<void> removeCoupon() => _run(() async => _set(await api.delete('/cart/$token/coupon') as Json));
  Future<void> setCountry(String code) => _run(() async => _set(await api.put('/cart/$token/country', {'countryCode': code}) as Json));
  Future<void> priceFor(String? city) async => _set(await api.get('/cart/$token', {'city': city}) as Json);
}

String newIdempotencyKey() {
  final r = Random.secure();
  return List.generate(24, (_) => r.nextInt(16).toRadixString(16)).join();
}
