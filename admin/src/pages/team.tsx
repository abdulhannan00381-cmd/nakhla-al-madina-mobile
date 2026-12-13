import { useState } from 'react';
import { Badge, Button, Drawer, Group, Modal, Radio, Select, Stack, Switch, Table, Text, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconPlus } from '@tabler/icons-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { confirm, DataTable, fail, fmtDate, Loading, ok, PageHeader } from '../components/ui';
import { TempPasswordAlert } from './customers';

interface Member { id: number; email: string; name: string; isActive: boolean; totpEnabled: boolean; mustChangePassword: boolean; lastLoginAt: string | null; createdAt: string; locked: boolean; invitePending: boolean; role: { id: number; name: string; isSuperAdmin: boolean } }
interface Session { familyId: string; userAgent: string | null; ip: string | null; createdAt: string; expiresAt: string; current?: boolean }
interface Login { id: number; success: boolean; reason: string | null; ip: string | null; userAgent: string | null; createdAt: string }
export const shortAgent = (ua: string | null) => {
  if (!ua) return 'Unknown device';
  const b = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Linux/.test(ua) ? 'Linux' : '';
  return `${b}${os ? ` on ${os}` : ''}`;
};

export function SessionsTable({ sessions, onRevoke }: { sessions: Session[]; onRevoke: (s: Session) => void }) {
  if (!sessions.length) return <Text size="sm" c="dimmed">No active sessions</Text>;
  return (
    <Table>
      <Table.Tbody>
        {sessions.map((s) => (
          <Table.Tr key={s.familyId}>
            <Table.Td><Text size="sm">{shortAgent(s.userAgent)} {s.current && <Badge size="xs">This device</Badge>}</Text><Text size="xs" c="dimmed">{s.ip ?? ''} · signed in {fmtDate(s.createdAt)}</Text></Table.Td>
            <Table.Td ta="right">{!s.current && <Button size="compact-xs" variant="subtle" color="red" onClick={() => onRevoke(s)}>Sign out</Button>}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}
export function LoginsTable({ logins }: { logins: Login[] }) {
  return (
    <Table>
      <Table.Tbody>
        {logins.map((l) => (
          <Table.Tr key={l.id}>
            <Table.Td><Badge size="xs" color={l.success ? 'avocado' : 'red'} variant="light">{l.success ? 'Signed in' : 'Failed'}</Badge> {l.reason && <Text span size="xs" c="dimmed">{l.reason.replace(/_/g, ' ')}</Text>}</Table.Td>
            <Table.Td><Text size="xs">{shortAgent(l.userAgent)} · {l.ip ?? ''}</Text></Table.Td>
            <Table.Td><Text size="xs">{fmtDate(l.createdAt)}</Text></Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

function MemberDrawer({ id, roles, onClose, onTempPassword }: { id: number | null; roles: { id: number; name: string }[]; onClose: () => void; onTempPassword: (p: string) => void }) {
  const qc = useQueryClient();
  const { me } = useAuth();
  const { data, refetch } = useQuery({ queryKey: ['team', id], queryFn: () => api.get<Member & { sessions: Session[]; logins: Login[] }>(`/team/${id}`), enabled: !!id });
  const reload = () => { refetch(); qc.invalidateQueries({ queryKey: ['team'] }); };
  const self = data?.id === me?.id;
  return (
    <Drawer opened={!!id} onClose={onClose} position="right" size="lg" title={data?.name ?? ''}>
      {!data ? <Loading /> : (
        <Stack>
          <Text size="sm" c="dimmed">{data.email} · added {fmtDate(data.createdAt, false)}</Text>
          <Select label="Role" disabled={self} data={roles.map((r) => ({ value: String(r.id), label: r.name }))} value={String(data.role.id)} onChange={async (v) => { try { await api.patch(`/team/${data.id}`, { roleId: Number(v) }); ok('Role changed'); reload(); } catch (e) { fail(e); } }} />
          <Switch label="Account active" disabled={self} checked={data.isActive} onChange={async (e) => { const on = e.currentTarget.checked; try { await api.patch(`/team/${data.id}`, { isActive: on }); reload(); } catch (err) { fail(err); } }} />
          <Group>
            <Button variant="default" size="xs" onClick={() => confirm({ title: 'Reset password?', message: 'A temporary password is created and they are signed out everywhere. They must change it when they sign in.', onConfirm: async () => { const r = await api.post<{ temporaryPassword?: string }>(`/team/${data.id}/reset-password`, { mode: 'temporary_password' }); if (r.temporaryPassword) onTempPassword(r.temporaryPassword); reload(); } })}>Reset password</Button>
            <Button variant="default" size="xs" onClick={() => api.post(`/team/${data.id}/reset-password`, { mode: 'email_link' }).then(() => ok('Reset link sent')).catch(fail)}>Email a reset link</Button>
            {data.locked && <Button variant="default" size="xs" onClick={() => api.post(`/team/${data.id}/unlock`).then(reload).catch(fail)}>Unlock</Button>}
            {data.totpEnabled && !self && <Button variant="default" size="xs" onClick={() => confirm({ title: 'Turn off two-step verification?', message: 'Do this only if they lost their phone. They can set it up again in their profile.', danger: true, onConfirm: async () => { await api.post(`/team/${data.id}/disable-2fa`); reload(); } })}>Turn off 2-step</Button>}
            {!self && <Button variant="subtle" color="red" size="xs" onClick={() => confirm({ title: `Remove ${data.name}?`, message: 'They lose access immediately. Their past actions stay in the audit log.', danger: true, confirmLabel: 'Remove', onConfirm: async () => { await api.del(`/team/${data.id}`); onClose(); qc.invalidateQueries({ queryKey: ['team'] }); } })}>Remove from team</Button>}
          </Group>
          <Text fw={700} mt="md">Active sessions</Text>
          <SessionsTable sessions={data.sessions} onRevoke={async (s) => { await api.del(`/team/${data.id}/sessions/${s.familyId}`); reload(); }} />
          <Text fw={700} mt="md">Recent sign-ins</Text>
          <LoginsTable logins={data.logins} />
        </Stack>
      )}
    </Drawer>
  );
}

export default function Team() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['team'], queryFn: () => api.get<Member[]>('/team') });
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api.get<{ roles: { id: number; name: string; description: string | null }[] }>('/roles') });
  const setup = useQuery({ queryKey: ['setup-status'], queryFn: () => api.get<{ emailConfigured: boolean }>('/auth/setup-status') });
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [tempPw, setTempPw] = useState<string | null>(null);
  const form = useForm({ initialValues: { name: '', email: '', roleId: null as string | null, mode: 'temporary_password' }, validate: { roleId: (v) => (v ? null : 'Choose a role'), email: (v) => (/^\S+@\S+\.\S+$/.test(v) ? null : 'Enter a valid email') } });
  const roleList = roles.data?.roles ?? [];
  return (
    <>
      <PageHeader title="Team" description="People who can sign in to this dashboard. What each person can do depends on their role." actions={<Button leftSection={<IconPlus size={16} />} onClick={() => { form.reset(); setAdding(true); }}>Add team member</Button>} />
      <DataTable rows={data} loading={isLoading} onRowClick={(m) => setOpen(m.id)} columns={[
        { key: 'n', title: 'Name', render: (m) => <><Text size="sm" fw={600}>{m.name}</Text><Text size="xs" c="dimmed">{m.email}</Text></> },
        { key: 'r', title: 'Role', render: (m) => <Badge variant="light" color={m.role.isSuperAdmin ? 'mango' : 'avocado'}>{m.role.name}</Badge> },
        { key: 's', title: 'Status', render: (m) => <Group gap={4}>{!m.isActive && <Badge color="gray">Disabled</Badge>}{m.locked && <Badge color="red">Locked</Badge>}{m.invitePending && <Badge color="blue" variant="light">Invite pending</Badge>}{m.totpEnabled && <Badge color="avocado" variant="outline">2-step on</Badge>}</Group> },
        { key: 'l', title: 'Last sign-in', render: (m) => <Text size="sm">{fmtDate(m.lastLoginAt)}</Text> },
      ]} />
      <Modal opened={adding} onClose={() => setAdding(false)} title="Add team member">
        <form onSubmit={form.onSubmit(async (v) => {
          try {
            const r = await api.post<{ temporaryPassword?: string }>('/team', { ...v, roleId: Number(v.roleId) });
            setAdding(false);
            qc.invalidateQueries({ queryKey: ['team'] });
            if (r.temporaryPassword) setTempPw(r.temporaryPassword); else ok('Invitation sent');
          } catch (e) { fail(e); }
        })}>
          <Stack>
            <TextInput label="Name" required {...form.getInputProps('name')} />
            <TextInput label="Email" required {...form.getInputProps('email')} />
            <Select label="Role" data={roleList.map((r) => ({ value: String(r.id), label: r.name }))} {...form.getInputProps('roleId')} />
            {form.values.roleId && <Text size="xs" c="dimmed">{roleList.find((r) => String(r.id) === form.values.roleId)?.description}</Text>}
            <Radio.Group label="How they get access" {...form.getInputProps('mode')}>
              <Stack gap={6} mt={6}>
                <Radio value="temporary_password" label="Create a temporary password (shown once; they must change it)" />
                <Radio value="invite" disabled={!setup.data?.emailConfigured} label={`Email an invitation link${setup.data?.emailConfigured ? '' : ' (email sending is not configured)'}`} />
              </Stack>
            </Radio.Group>
            <Button type="submit">Add</Button>
          </Stack>
        </form>
      </Modal>
      <MemberDrawer id={open} roles={roleList} onClose={() => setOpen(null)} onTempPassword={setTempPw} />
      <TempPasswordAlert password={tempPw} onClose={() => setTempPw(null)} />
    </>
  );
}
