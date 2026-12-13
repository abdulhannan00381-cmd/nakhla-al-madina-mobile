/// Money is always integer minor units from the server; never floating point.
String formatMoney(num? minor, String currency, [int? minorUnit]) {
  if (minor == null) return '';
  final unit = minorUnit ?? (const {'OMR', 'BHD', 'KWD'}.contains(currency) ? 3 : 2);
  final neg = minor < 0;
  final abs = minor.abs().toInt().toString().padLeft(unit + 1, '0');
  final whole = abs.substring(0, abs.length - unit);
  final frac = unit > 0 ? '.${abs.substring(abs.length - unit)}' : '';
  final grouped = whole.replaceAllMapped(RegExp(r'\B(?=(\d{3})+(?!\d))'), (_) => ',');
  return '${neg ? '-' : ''}$currency $grouped$frac';
}

String formatPrice(Map? price) {
  if (price == null) return '';
  return formatMoney(price['unitMinor'] as num?, price['currency'] as String? ?? 'AED', price['minorUnit'] as int?);
}
