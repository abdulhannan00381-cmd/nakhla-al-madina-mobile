import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';
import '../core/state.dart';

class OnboardingScreen extends StatefulWidget {
  const OnboardingScreen({super.key});
  @override
  State<OnboardingScreen> createState() => _OnboardingScreenState();
}

class _OnboardingScreenState extends State<OnboardingScreen> {
  final _pc = PageController();
  int _page = 0;
  static const _icons = [Icons.public_rounded, Icons.eco_rounded, Icons.local_shipping_rounded];

  @override
  Widget build(BuildContext context) {
    final app = context.watch<AppState>();
    final cs = Theme.of(context).colorScheme;
    return Scaffold(
      body: SafeArea(
        child: Column(children: [
          Align(alignment: Alignment.centerRight, child: TextButton(onPressed: app.finishOnboarding, child: Text(app.t('onboarding.skip')))),
          Expanded(
            child: PageView.builder(
              controller: _pc,
              itemCount: 3,
              onPageChanged: (i) => setState(() => _page = i),
              itemBuilder: (_, i) => Padding(
                padding: const EdgeInsets.symmetric(horizontal: 32),
                child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                  if (i == 0)
                    ClipRRect(borderRadius: BorderRadius.circular(32), child: Image.asset('assets/logo.webp', width: 170))
                  else
                    Container(
                      width: 170,
                      height: 170,
                      decoration: BoxDecoration(shape: BoxShape.circle, gradient: LinearGradient(colors: [cs.primary.withValues(alpha: 0.25), cs.secondary.withValues(alpha: 0.18)])),
                      child: Icon(_icons[i], size: 80, color: cs.primary),
                    ),
                  const SizedBox(height: 40),
                  Text(app.t('onboarding.${i + 1}.title'), textAlign: TextAlign.center, style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w800)),
                  const SizedBox(height: 14),
                  Text(app.t('onboarding.${i + 1}.body'), textAlign: TextAlign.center, style: TextStyle(color: cs.onSurfaceVariant, fontSize: 16, height: 1.45)),
                ]),
              ),
            ),
          ),
          Row(mainAxisAlignment: MainAxisAlignment.center, children: List.generate(3, (i) => AnimatedContainer(duration: const Duration(milliseconds: 250), margin: const EdgeInsets.all(4), width: i == _page ? 26 : 8, height: 8, decoration: BoxDecoration(color: i == _page ? cs.primary : cs.outlineVariant, borderRadius: BorderRadius.circular(4))))),
          Padding(
            padding: const EdgeInsets.all(24),
            child: FilledButton(
              style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(54)),
              onPressed: () => _page < 2 ? _pc.nextPage(duration: const Duration(milliseconds: 300), curve: Curves.easeOut) : app.finishOnboarding(),
              child: Text(app.t(_page < 2 ? 'onboarding.next' : 'onboarding.start')),
            ),
          ),
        ]),
      ),
    );
  }
}

