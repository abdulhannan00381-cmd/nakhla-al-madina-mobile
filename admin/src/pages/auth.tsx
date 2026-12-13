import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Alert, Anchor, Button, Center, Image, Paper, PasswordInput, PinInput, Stack, Text, TextInput, Title } from '@mantine/core';
import { useForm } from '@mantine/form';
import { IconAlertCircle, IconCheck } from '@tabler/icons-react';
import { api, errorMessage } from '../api';
import { useAuth, type Me } from '../auth';

function AuthCard({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <Center mih="100vh" p="md" bg="var(--mantine-color-body)">
      <Paper withBorder shadow="sm" p="xl" w={420} maw="100%">
        <Stack align="center" gap={6} mb="lg">
          <Image src="/admin/logo.webp" alt="Nakhla Al Madina" w={72} h={72} fit="contain" />
          <Title order={3}>{title}</Title>
          {subtitle && (
            <Text size="sm" c="dimmed" ta="center">
              {subtitle}
            </Text>
          )}
        </Stack>
        {children}
      </Paper>
    </Center>
  );
}

const passwordRule = (v: string) => (v.length < 10 ? 'Use at least 10 characters' : !/[a-zA-Z]/.test(v) || !/\d/.test(v) ? 'Use letters and numbers' : null);

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [needTotp, setNeedTotp] = useState(false);
  const [busy, setBusy] = useState(false);
  const form = useForm({ initialValues: { email: '', password: '', totp: '' }, validate: { email: (v) => (/^\S+@\S+$/.test(v) ? null : 'Enter your email') } });

  useEffect(() => {
    api.get<{ needsSetup: boolean }>('/auth/setup-status').then((s) => s.needsSetup && navigate('/setup')).catch(() => undefined);
  }, [navigate]);

  const submit = form.onSubmit(async (v) => {
    setBusy(true);
    setError(null);
    try {
      const r = await login(v.email, v.password, needTotp ? v.totp : undefined);
      if (r === 'totp') setNeedTotp(true);
      else navigate('/', { replace: true });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  });

  return (
    <AuthCard title="Admin sign in" subtitle="Nakhla Al Madina dashboard">
      <form onSubmit={submit}>
        <Stack>
          {error && (
            <Alert color="red" icon={<IconAlertCircle size={18} />}>
              {error}
            </Alert>
          )}
          {!needTotp ? (
            <>
              <TextInput label="Email" type="email" autoComplete="username" required {...form.getInputProps('email')} />
              <PasswordInput label="Password" autoComplete="current-password" required {...form.getInputProps('password')} />
            </>
          ) : (
            <Stack gap={6} align="center">
              <Text size="sm">Enter the 6-digit code from your authenticator app</Text>
              <PinInput length={6} type="number" oneTimeCode autoFocus {...form.getInputProps('totp')} />
            </Stack>
          )}
          <Button type="submit" loading={busy} fullWidth>
            {needTotp ? 'Verify' : 'Sign in'}
          </Button>
          <Anchor component={Link} to="/forgot-password" size="sm" ta="center">
            Forgot your password?
          </Anchor>
        </Stack>
      </form>
    </AuthCard>
  );
}

export function ForgotPasswordPage() {
  const [sent, setSent] = useState<null | { emailConfigured: boolean }>(null);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <AuthCard title="Reset password" subtitle="We’ll email you a link to choose a new password.">
      {sent ? (
        <Stack>
          <Alert color={sent.emailConfigured ? 'avocado' : 'yellow'} icon={<IconCheck size={18} />}>
            {sent.emailConfigured
              ? 'If that email belongs to a team member, a reset link is on its way. It is valid for 1 hour.'
              : 'Email is not configured on this server, so no link can be sent. Ask a Super Admin to reset your password from the Team page.'}
          </Alert>
          <Anchor component={Link} to="/" ta="center" size="sm">
            Back to sign in
          </Anchor>
        </Stack>
      ) : (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              setSent(await api.post('/auth/forgot-password', { email }));
            } finally {
              setBusy(false);
            }
          }}
        >
          <Stack>
            <TextInput label="Email" type="email" required value={email} onChange={(e) => setEmail(e.currentTarget.value)} />
            <Button type="submit" loading={busy}>
              Send reset link
            </Button>
            <Anchor component={Link} to="/" ta="center" size="sm">
              Back to sign in
            </Anchor>
          </Stack>
        </form>
      )}
    </AuthCard>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const invite = params.get('invite') === '1';
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useForm({ initialValues: { password: '', confirm: '' }, validate: { password: passwordRule, confirm: (v, all) => (v === all.password ? null : 'Passwords do not match') } });
  return (
    <AuthCard title={invite ? 'Welcome to the team' : 'Choose a new password'} subtitle={invite ? 'Set a password to activate your dashboard account.' : undefined}>
      {done ? (
        <Stack>
          <Alert color="avocado">Your password is set. You can sign in now.</Alert>
          <Button component={Link} to="/">
            Sign in
          </Button>
        </Stack>
      ) : (
        <form
          onSubmit={form.onSubmit(async (v) => {
            setError(null);
            try {
              await api.post('/auth/reset-password', { token, newPassword: v.password });
              setDone(true);
            } catch (e) {
              setError(errorMessage(e));
            }
          })}
        >
          <Stack>
            {!token && <Alert color="red">This link is incomplete. Open the link from your email again.</Alert>}
            {error && <Alert color="red">{error}</Alert>}
            <PasswordInput label="New password" description="At least 10 characters with letters and numbers" autoComplete="new-password" {...form.getInputProps('password')} />
            <PasswordInput label="Repeat password" autoComplete="new-password" {...form.getInputProps('confirm')} />
            <Button type="submit" disabled={!token}>
              Save password
            </Button>
          </Stack>
        </form>
      )}
    </AuthCard>
  );
}

/** First-run setup when the server was started without ADMIN_EMAIL (uses the one-time token printed in the server log). */
export function SetupPage() {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const form = useForm({
    initialValues: { setupToken: '', name: '', email: '', password: '' },
    validate: { password: passwordRule, name: (v) => (v.trim().length < 2 ? 'Enter your name' : null), email: (v) => (/^\S+@\S+$/.test(v) ? null : 'Enter a valid email') },
  });
  return (
    <AuthCard title="Set up your dashboard" subtitle="Create the first Super Admin account. The setup token is printed once in the server log.">
      <form
        onSubmit={form.onSubmit(async (v) => {
          setError(null);
          try {
            await api.post('/auth/setup', v);
            navigate('/', { replace: true });
          } catch (e) {
            setError(errorMessage(e));
          }
        })}
      >
        <Stack>
          {error && <Alert color="red">{error}</Alert>}
          <TextInput label="Setup token" required {...form.getInputProps('setupToken')} />
          <TextInput label="Your name" required {...form.getInputProps('name')} />
          <TextInput label="Email" type="email" required {...form.getInputProps('email')} />
          <PasswordInput label="Password" description="At least 10 characters with letters and numbers" required {...form.getInputProps('password')} />
          <Button type="submit">Create account</Button>
        </Stack>
      </form>
    </AuthCard>
  );
}

export function ForcePasswordChange() {
  const { setMe, logout } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const form = useForm({
    initialValues: { current: '', password: '', confirm: '' },
    validate: { password: (v, all) => passwordRule(v) ?? (v === all.current ? 'Choose a password different from the temporary one' : null), confirm: (v, all) => (v === all.password ? null : 'Passwords do not match') },
  });
  return (
    <AuthCard title="Change your password" subtitle="You signed in with a temporary password. Choose your own to continue.">
      <form
        onSubmit={form.onSubmit(async (v) => {
          setError(null);
          try {
            setMe(await api.post<Me>('/profile/password', { currentPassword: v.current, newPassword: v.password }));
          } catch (e) {
            setError(errorMessage(e));
          }
        })}
      >
        <Stack>
          {error && <Alert color="red">{error}</Alert>}
          <PasswordInput label="Temporary password" autoComplete="current-password" required {...form.getInputProps('current')} />
          <PasswordInput label="New password" description="At least 10 characters with letters and numbers" autoComplete="new-password" required {...form.getInputProps('password')} />
          <PasswordInput label="Repeat new password" autoComplete="new-password" required {...form.getInputProps('confirm')} />
          <Button type="submit">Save and continue</Button>
          <Button variant="subtle" color="gray" onClick={() => logout()}>
            Sign out
          </Button>
        </Stack>
      </form>
    </AuthCard>
  );
}
