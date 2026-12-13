import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';
import '../core/api.dart';
import '../core/state.dart';
import '../widgets/common.dart';
import 'admin_screen.dart';
import 'checkout_screen.dart';

class _AuthScaffold extends StatelessWidget {
  const _AuthScaffold({required this.title, required this.subtitle, required this.children});
  final String title, subtitle;
  final List<Widget> children;
  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(),
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(24, 0, 24, 24), children: [
          Center(child: ClipRRect(borderRadius: BorderRadius.circular(22), child: Image.asset('assets/logo.webp', width: 88, height: 88))),
          const SizedBox(height: 20),
          Text(title, textAlign: TextAlign.center, style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w800)),
          const SizedBox(height: 6),
          Text(subtitle, textAlign: TextAlign.center, style: TextStyle(color: cs.onSurfaceVariant)),
          const SizedBox(height: 28),
          ...children,
        ]),
      ),
    );
  }
}

class _PasswordField extends StatefulWidget {
  const _PasswordField({required this.controller, required this.label, this.helper, this.newPassword = false});
  final TextEditingController controller;
  final String label;
  final String? helper;
  final bool newPassword;
  @override
  State<_PasswordField> createState() => _PasswordFieldState();
}

class _PasswordFieldState extends State<_PasswordField> {
  bool _hide = true;
  @override
  Widget build(BuildContext context) => TextFormField(
        controller: widget.controller,
        obscureText: _hide,
        autofillHints: [widget.newPassword ? AutofillHints.newPassword : AutofillHints.password],
        validator: (v) => (v ?? '').isEmpty ? context.t('error.required') : null,
        decoration: InputDecoration(labelText: widget.label, helperText: widget.helper, helperMaxLines: 2, prefixIcon: const Icon(Icons.lock_outline_rounded), suffixIcon: IconButton(onPressed: () => setState(() => _hide = !_hide), icon: Icon(_hide ? Icons.visibility_outlined : Icons.visibility_off_outlined))),
      );
}

String? _emailCheck(BuildContext c, String? v) => RegExp(r'^\S+@\S+\.\S+$').hasMatch(v?.trim() ?? '') ? null : c.t('error.invalid_email');

class SignInScreen extends StatefulWidget {
  const SignInScreen({super.key, this.thenCheckout = false});
  final bool thenCheckout;
  @override
  State<SignInScreen> createState() => _SignInScreenState();
}

class _SignInScreenState extends State<SignInScreen> {
  final _form = GlobalKey<FormState>();
  final _email = TextEditingController(), _pw = TextEditingController();
  bool _busy = false;

  Future<void> _submit() async {
    if (!_form.currentState!.validate()) return;
    setState(() => _busy = true);
    final cart = context.read<CartState>();
    final ok = await guard(context, () async {
      final token = await context.read<AuthState>().login(_email.text.trim(), _pw.text, cart.token);
      await cart.adopt(token);
    });
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) {
      if (widget.thenCheckout) {
        Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => const CheckoutScreen()));
      } else {
        Navigator.of(context).pop();
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return _AuthScaffold(title: context.t('auth.sign_in'), subtitle: context.t('account.guest.body'), children: [
      Form(
        key: _form,
        child: AutofillGroup(
          child: Column(children: [
            TextFormField(controller: _email, keyboardType: TextInputType.emailAddress, autofillHints: const [AutofillHints.email], decoration: InputDecoration(labelText: context.t('auth.email'), prefixIcon: const Icon(Icons.alternate_email_rounded)), validator: (v) => _emailCheck(context, v)),
            const SizedBox(height: 12),
            _PasswordField(controller: _pw, label: context.t('auth.password')),
          ]),
        ),
      ),
      Align(alignment: Alignment.centerRight, child: TextButton(onPressed: () => context.push(const ForgotPasswordScreen()), child: Text(context.t('auth.forgot')))),
      const SizedBox(height: 8),
      FilledButton(onPressed: _busy ? null : _submit, child: _busy ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.5)) : Text(context.t('auth.sign_in'))),
      const SizedBox(height: 12),
      OutlinedButton(onPressed: () => Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => RegisterScreen(thenCheckout: widget.thenCheckout))), child: Text(context.t('auth.no_account'))),
      const SizedBox(height: 28),
      Row(children: [Expanded(child: Divider(color: cs.outlineVariant)), Padding(padding: const EdgeInsets.symmetric(horizontal: 10), child: Text(context.t('admin.divider'), style: TextStyle(color: cs.onSurfaceVariant, fontSize: 12))), Expanded(child: Divider(color: cs.outlineVariant))]),
      const SizedBox(height: 8),
      TextButton.icon(onPressed: () => context.push(const AdminScreen()), icon: const Icon(Icons.admin_panel_settings_outlined), label: Text(context.t('admin.sign_in'))),
    ]);
  }
}

class RegisterScreen extends StatefulWidget {
  const RegisterScreen({super.key, this.thenCheckout = false});
  final bool thenCheckout;
  @override
  State<RegisterScreen> createState() => _RegisterScreenState();
}

class _RegisterScreenState extends State<RegisterScreen> {
  final _form = GlobalKey<FormState>();
  final _name = TextEditingController(), _email = TextEditingController(), _phone = TextEditingController(), _pw = TextEditingController();
  bool _busy = false;

  Future<void> _submit() async {
    if (!_form.currentState!.validate()) return;
    setState(() => _busy = true);
    final cart = context.read<CartState>();
    final ok = await guard(context, () async {
      final token = await context.read<AuthState>().register(_name.text.trim(), _email.text.trim(), _pw.text, _phone.text.trim(), cart.token);
      await cart.adopt(token ?? cart.token);
    });
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) {
      if (widget.thenCheckout) {
        Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => const CheckoutScreen()));
      } else {
        Navigator.of(context).pop();
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return _AuthScaffold(title: context.t('auth.register'), subtitle: context.t('app.tagline'), children: [
      Form(
        key: _form,
        child: AutofillGroup(
          child: Column(children: [
            TextFormField(controller: _name, textCapitalization: TextCapitalization.words, autofillHints: const [AutofillHints.name], decoration: InputDecoration(labelText: context.t('auth.name'), prefixIcon: const Icon(Icons.person_outline_rounded)), validator: (v) => (v?.trim().length ?? 0) < 2 ? context.t('error.required') : null),
            const SizedBox(height: 12),
            TextFormField(controller: _email, keyboardType: TextInputType.emailAddress, autofillHints: const [AutofillHints.email], decoration: InputDecoration(labelText: context.t('auth.email'), prefixIcon: const Icon(Icons.alternate_email_rounded)), validator: (v) => _emailCheck(context, v)),
            const SizedBox(height: 12),
            TextFormField(controller: _phone, keyboardType: TextInputType.phone, autofillHints: const [AutofillHints.telephoneNumber], decoration: InputDecoration(labelText: context.t('auth.phone'), prefixIcon: const Icon(Icons.phone_outlined)), validator: (v) => (v ?? '').trim().isEmpty || RegExp(r'^\+?[0-9 ()-]{7,20}$').hasMatch(v!.trim()) ? null : context.t('error.invalid_phone')),
            const SizedBox(height: 12),
            _PasswordField(controller: _pw, label: context.t('auth.password'), helper: context.t('auth.password_rules'), newPassword: true),
          ]),
        ),
      ),
      const SizedBox(height: 20),
      FilledButton(onPressed: _busy ? null : _submit, child: _busy ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.5)) : Text(context.t('auth.register'))),
      const SizedBox(height: 10),
      Text(context.t('auth.terms_notice'), textAlign: TextAlign.center, style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant)),
      TextButton(onPressed: () => Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => SignInScreen(thenCheckout: widget.thenCheckout))), child: Text(context.t('auth.have_account'))),
    ]);
  }
}

class ForgotPasswordScreen extends StatefulWidget {
  const ForgotPasswordScreen({super.key});
  @override
  State<ForgotPasswordScreen> createState() => _ForgotPasswordScreenState();
}

class _ForgotPasswordScreenState extends State<ForgotPasswordScreen> {
  final _form = GlobalKey<FormState>();
  final _email = TextEditingController(), _code = TextEditingController(), _pw = TextEditingController();
  bool _sent = false, _busy = false;

  @override
  Widget build(BuildContext context) {
    return _AuthScaffold(title: context.t('auth.forgot.title'), subtitle: context.t(_sent ? 'auth.forgot.sent' : 'auth.forgot.body'), children: [
      Form(
        key: _form,
        child: Column(children: [
          TextFormField(controller: _email, enabled: !_sent, keyboardType: TextInputType.emailAddress, decoration: InputDecoration(labelText: context.t('auth.email'), prefixIcon: const Icon(Icons.alternate_email_rounded)), validator: (v) => _emailCheck(context, v)),
          if (_sent) ...[
            const SizedBox(height: 12),
            TextFormField(controller: _code, textCapitalization: TextCapitalization.characters, decoration: InputDecoration(labelText: context.t('auth.reset.code'), prefixIcon: const Icon(Icons.pin_outlined)), validator: (v) => (v?.trim().length ?? 0) < 6 ? context.t('error.required') : null),
            const SizedBox(height: 12),
            _PasswordField(controller: _pw, label: context.t('auth.reset.new_password'), helper: context.t('auth.password_rules'), newPassword: true),
          ],
        ]),
      ),
      const SizedBox(height: 20),
      FilledButton(
        onPressed: _busy
            ? null
            : () async {
                if (!_form.currentState!.validate()) return;
                setState(() => _busy = true);
                final ok = await guard(context, () async {
                  if (!_sent) {
                    await api.post('/auth/forgot-password', {'email': _email.text.trim()});
                  } else {
                    await api.post('/auth/reset-password', {'email': _email.text.trim(), 'code': _code.text.trim(), 'newPassword': _pw.text});
                  }
                });
                if (!context.mounted) return;
                setState(() => _busy = false);
                if (ok && !_sent) {
                  setState(() => _sent = true);
                } else if (ok) {
                  context.toast(context.t('auth.reset.done'));
                  Navigator.of(context).pop();
                }
              },
        child: Text(context.t(_sent ? 'common.save' : 'common.continue')),
      ),
    ]);
  }
}
