import { useState } from 'react';
import { Alert, Badge, Button, Card, Code, Grid, Group, Image, PasswordInput, PinInput, SegmentedControl, Stack, Text, TextInput, useMantineColorScheme } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { useAuth } from '../auth';
import { AsyncButton, confirm, ok, PageHeader } from '../components/ui';
import { LoginsTable, SessionsTable } from './team';

export default function Profile() {
  const { me, setMe } = useAuth();
  const { setColorScheme } = useMantineColorScheme();
  const sessions = useQuery({ queryKey: ['my-sessions'], queryFn: () => api.get<{ familyId: string; userAgent: string | null; ip: string | null; createdAt: string; expiresAt: string; current: boolean }[]>('/profile/sessions') });
  const logins = useQuery({ queryKey: ['my-logins'], queryFn: () => api.get<{ id: number; success: boolean; reason: string | null; ip: string | null; userAgent: string | null; createdAt: string }[]>('/profile/logins') });
  const [name, setName] = useState(me?.name ?? '');
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [mail, setMail] = useState({ newEmail: '', currentPassword: '' });
  const [totp, setTotp] = useState<{ secret: string; qrDataUrl: string } | null>(null);
  const [code, setCode] = useState('');
  const [disablePw, setDisablePw] = useState('');
  if (!me) return null;
  return (
    <>
      <PageHeader title="My profile" description={`${me.email} · ${me.role.name}`} />
      <Grid gap="lg">
        <Grid.Col span={{ base: 12, lg: 6 }}>
          <Stack>
            <Card><Stack>
              <Text fw={700}>Details</Text>
              <TextInput label="Name" value={name} onChange={(e) => setName(e.currentTarget.value)} />
              <div>
                <Text size="sm" fw={500} mb={4}>Appearance</Text>
                <SegmentedControl value={me.themePref} data={[{ value: 'system', label: 'Match device' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} onChange={async (v) => { setMe(await api.patch('/profile', { themePref: v })); setColorScheme(v === 'system' ? 'auto' : (v as 'light' | 'dark')); }} />
              </div>
              <Group><AsyncButton disabled={name.trim().length < 2 || name === me.name} onClick={async () => { setMe(await api.patch('/profile', { name: name.trim() })); ok('Saved'); }}>Save</AsyncButton></Group>
            </Stack></Card>

            <Card><Stack>
              <Text fw={700}>Change password</Text>
              <PasswordInput label="Current password" autoComplete="current-password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.currentTarget.value })} />
              <PasswordInput label="New password" description="At least 12 characters. A short sentence is easy to remember." autoComplete="new-password" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.currentTarget.value })} />
              <PasswordInput label="Repeat new password" autoComplete="new-password" value={pw.confirm} error={pw.confirm && pw.confirm !== pw.newPassword ? 'Passwords do not match' : null} onChange={(e) => setPw({ ...pw, confirm: e.currentTarget.value })} />
              <Text size="xs" c="dimmed">Changing your password signs you out on all other devices.</Text>
              <Group><AsyncButton disabled={!pw.currentPassword || pw.newPassword.length < 12 || pw.newPassword !== pw.confirm} onClick={async () => { setMe(await api.post('/profile/password', { currentPassword: pw.currentPassword, newPassword: pw.newPassword })); setPw({ currentPassword: '', newPassword: '', confirm: '' }); ok('Password changed'); sessions.refetch(); }}>Change password</AsyncButton></Group>
            </Stack></Card>

            <Card><Stack>
              <Text fw={700}>Change email</Text>
              <TextInput label="New email" value={mail.newEmail} onChange={(e) => setMail({ ...mail, newEmail: e.currentTarget.value })} />
              <PasswordInput label="Current password" value={mail.currentPassword} onChange={(e) => setMail({ ...mail, currentPassword: e.currentTarget.value })} />
              <Group><AsyncButton disabled={!mail.newEmail || !mail.currentPassword} onClick={async () => { setMe(await api.post('/profile/email', mail)); setMail({ newEmail: '', currentPassword: '' }); ok('Email changed'); }}>Change email</AsyncButton></Group>
            </Stack></Card>
          </Stack>
        </Grid.Col>

        <Grid.Col span={{ base: 12, lg: 6 }}>
          <Stack>
            <Card><Stack>
              <Group justify="space-between"><Text fw={700}>Two-step verification</Text><Badge color={me.totpEnabled ? 'avocado' : 'gray'} variant="light">{me.totpEnabled ? 'On' : 'Off'}</Badge></Group>
              <Text size="sm" c="dimmed">Ask for a 6-digit code from an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password…) each time you sign in. Strongly recommended for Super Admins.</Text>
              {!me.totpEnabled && !totp && <Group><AsyncButton onClick={async () => setTotp(await api.post('/profile/totp/setup'))}>Set up</AsyncButton></Group>}
              {!me.totpEnabled && totp && (
                <Stack align="flex-start">
                  <Text size="sm">1. Scan this code with your authenticator app:</Text>
                  <Image src={totp.qrDataUrl} alt="QR code for the authenticator app" w={180} h={180} />
                  <Text size="xs" c="dimmed">Can’t scan? Enter this key: <Code>{totp.secret}</Code></Text>
                  <Text size="sm">2. Enter the 6-digit code it shows:</Text>
                  <PinInput length={6} type="number" oneTimeCode value={code} onChange={setCode} />
                  <AsyncButton disabled={code.length !== 6} onClick={async () => { setMe(await api.post('/profile/totp/enable', { code })); setTotp(null); setCode(''); ok('Two-step verification is on'); }}>Turn on</AsyncButton>
                </Stack>
              )}
              {me.totpEnabled && (
                <Group align="flex-end">
                  <PasswordInput label="Current password" value={disablePw} onChange={(e) => setDisablePw(e.currentTarget.value)} />
                  <Button variant="subtle" color="red" disabled={!disablePw} onClick={() => confirm({ title: 'Turn off two-step verification?', message: 'Your account becomes easier to break into.', danger: true, onConfirm: async () => { setMe(await api.post('/profile/totp/disable', { currentPassword: disablePw })); setDisablePw(''); } })}>Turn off</Button>
                </Group>
              )}
            </Stack></Card>

            <Card><Stack>
              <Group justify="space-between">
                <Text fw={700}>Where you’re signed in</Text>
                {(sessions.data?.length ?? 0) > 1 && <Button size="xs" variant="subtle" color="red" onClick={() => confirm({ title: 'Sign out other devices?', message: 'Every other session ends now.', onConfirm: async () => { for (const s of sessions.data ?? []) if (!s.current) await api.del(`/profile/sessions/${s.familyId}`); sessions.refetch(); } })}>Sign out all others</Button>}
              </Group>
              <SessionsTable sessions={sessions.data ?? []} onRevoke={async (s) => { await api.del(`/profile/sessions/${s.familyId}`); sessions.refetch(); }} />
            </Stack></Card>

            <Card><Stack>
              <Text fw={700}>Recent sign-in attempts</Text>
              <Alert color="gray" p="xs">If you see a failed attempt you don’t recognise, change your password and turn on two-step verification.</Alert>
              <LoginsTable logins={logins.data ?? []} />
            </Stack></Card>
          </Stack>
        </Grid.Col>
      </Grid>
    </>
  );
}
