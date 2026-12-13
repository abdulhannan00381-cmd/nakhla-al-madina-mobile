import 'package:material_ui/material_ui.dart';

/// Material 3 theme built from the store's approved accent colour.
ThemeData buildTheme(Color accent, Brightness b) {
  final dark = b == Brightness.dark;
  final scheme = ColorScheme.fromSeed(
    seedColor: const Color(0xFF3F6B22),
    brightness: b,
    primary: accent,
    onPrimary: dark ? const Color(0xFF14210A) : Colors.white,
    secondary: dark ? const Color(0xFFFFB547) : const Color(0xFF8A5A00),
    surface: dark ? const Color(0xFF121610) : const Color(0xFFFBFCF7),
  );
  final base = ThemeData(useMaterial3: true, colorScheme: scheme, brightness: b);
  final radius = BorderRadius.circular(14);
  return base.copyWith(
    scaffoldBackgroundColor: scheme.surface,
    appBarTheme: AppBarTheme(backgroundColor: scheme.surface, surfaceTintColor: Colors.transparent, centerTitle: false, elevation: 0, titleTextStyle: base.textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w700, color: scheme.onSurface)),
    cardTheme: CardThemeData(elevation: 0, color: dark ? const Color(0xFF1B2118) : Colors.white, shape: RoundedRectangleBorder(borderRadius: radius, side: BorderSide(color: scheme.outlineVariant.withValues(alpha: 0.5))), margin: EdgeInsets.zero),
    filledButtonTheme: FilledButtonThemeData(style: FilledButton.styleFrom(minimumSize: const Size(48, 52), shape: RoundedRectangleBorder(borderRadius: radius), textStyle: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16))),
    outlinedButtonTheme: OutlinedButtonThemeData(style: OutlinedButton.styleFrom(minimumSize: const Size(48, 52), shape: RoundedRectangleBorder(borderRadius: radius))),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: dark ? const Color(0xFF1B2118) : const Color(0xFFF2F5EC),
      border: OutlineInputBorder(borderRadius: radius, borderSide: BorderSide.none),
      enabledBorder: OutlineInputBorder(borderRadius: radius, borderSide: BorderSide.none),
      focusedBorder: OutlineInputBorder(borderRadius: radius, borderSide: BorderSide(color: scheme.primary, width: 2)),
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
    ),
    navigationBarTheme: NavigationBarThemeData(indicatorColor: scheme.primary.withValues(alpha: 0.16), backgroundColor: dark ? const Color(0xFF171C14) : Colors.white, height: 68, labelTextStyle: WidgetStatePropertyAll(base.textTheme.labelSmall?.copyWith(fontWeight: FontWeight.w600))),
    chipTheme: base.chipTheme.copyWith(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20))),
    snackBarTheme: const SnackBarThemeData(behavior: SnackBarBehavior.floating),
  );
}
