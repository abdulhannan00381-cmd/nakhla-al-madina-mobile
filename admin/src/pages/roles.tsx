import { useEffect, useState } from 'react';
import { ActionIcon, Badge, Button, Card, Checkbox, Group, Menu, Modal, ScrollArea, Stack, Table, Text, TextInput, Textarea } from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconCopy, IconDots, IconPlus, IconTrash } from '@tabler/icons-react';
import { api } from '../api';
import { AsyncButton, confirm, fail, humanize, Loading, ok, PageHeader } from '../components/ui';

interface Role { id: number; name: string; description: string | null; isSystem: boolean; isSuperAdmin: boolean; permissions: Record<string, string[]>; userCount: number }

export default function Roles() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['roles'], queryFn: () => api.get<{ modules: string[]; actions: string[]; roles: Role[] }>('/roles') });
  const [selected, setSelected] = useState<number | null>(null);
  const [draft, setDraft] = useState<Role | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const role = data?.roles.find((r) => r.id === selected) ?? data?.roles[0];
  useEffect(() => { if (role) setDraft(structuredClone(role)); }, [role]);
  if (!data || !draft || !role) return <Loading />;
  const reload = () => qc.invalidateQueries({ queryKey: ['roles'] });
  const has = (m: string, a: string) => draft.isSuperAdmin || (draft.permissions[m] ?? []).includes(a);
  const toggle = (m: string, a: string, on: boolean) => {
    const cur = new Set(draft.permissions[m] ?? []);
    if (on) { cur.add(a); if (a !== 'view') cur.add('view'); } else { cur.delete(a); if (a === 'view') cur.clear(); }
    setDraft({ ...draft, permissions: { ...draft.permissions, [m]: [...cur] } });
  };
  const dirty = JSON.stringify(draft) !== JSON.stringify(role);
  return (
    <>
      <PageHeader title="Roles & permissions" description="A role is a set of permissions. Give each team member the smallest role that lets them do their job. Super Admin always has every permission." actions={<Button leftSection={<IconPlus size={16} />} onClick={() => { setNewName(''); setCreating(true); }}>New role</Button>} />
      <Group align="flex-start" wrap="nowrap">
        <Stack gap={6} w={240} style={{ flexShrink: 0 }}>
          {data.roles.map((r) => (
            <Card key={r.id} padding="sm" withBorder className="nk-clickable" style={{ borderColor: r.id === role.id ? 'var(--mantine-color-avocado-6)' : undefined }} onClick={() => setSelected(r.id)}>
              <Group justify="space-between" wrap="nowrap">
                <div>
                  <Text size="sm" fw={600}>{r.name}</Text>
                  <Text size="xs" c="dimmed">{r.userCount} {r.userCount === 1 ? 'person' : 'people'}{r.isSystem ? ' · built-in' : ''}</Text>
                </div>
                <Menu>
                  <Menu.Target><ActionIcon variant="subtle" aria-label="Role actions" onClick={(e) => e.stopPropagation()}><IconDots size={16} /></ActionIcon></Menu.Target>
                  <Menu.Dropdown>
                    <Menu.Item leftSection={<IconCopy size={14} />} onClick={async () => { try { const c = await api.post<Role>(`/roles/${r.id}/duplicate`); reload(); setSelected(c.id); } catch (e) { fail(e); } }}>Duplicate</Menu.Item>
                    {!r.isSystem && <Menu.Item color="red" leftSection={<IconTrash size={14} />} onClick={() => confirm({ title: `Delete ${r.name}?`, message: 'Only roles nobody uses can be deleted.', danger: true, onConfirm: async () => { await api.del(`/roles/${r.id}`); setSelected(null); reload(); } })}>Delete</Menu.Item>}
                  </Menu.Dropdown>
                </Menu>
              </Group>
            </Card>
          ))}
        </Stack>
        <Card style={{ flex: 1, minWidth: 0 }}>
          <Stack>
            <Group grow align="flex-start">
              <TextInput label="Role name" value={draft.name} disabled={draft.isSuperAdmin} onChange={(e) => setDraft({ ...draft, name: e.currentTarget.value })} />
              <Textarea label="Description" autosize value={draft.description ?? ''} disabled={draft.isSuperAdmin} onChange={(e) => setDraft({ ...draft, description: e.currentTarget.value })} />
            </Group>
            {draft.isSuperAdmin && <Badge color="mango" variant="light">Super Admin has every permission and cannot be changed</Badge>}
            <ScrollArea>
              <Table striped withTableBorder miw={560}>
                <Table.Thead>
                  <Table.Tr><Table.Th>Area</Table.Th>{data.actions.map((a) => <Table.Th key={a} ta="center">{humanize(a)}</Table.Th>)}</Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {data.modules.map((m) => (
                    <Table.Tr key={m}>
                      <Table.Td>{humanize(m)}</Table.Td>
                      {data.actions.map((a) => (
                        <Table.Td key={a} ta="center">
                          <Checkbox aria-label={`${humanize(m)}: ${a}`} style={{ display: 'inline-block' }} checked={has(m, a)} disabled={draft.isSuperAdmin || m === 'users'} onChange={(e) => toggle(m, a, e.currentTarget.checked)} />
                        </Table.Td>
                      ))}
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </ScrollArea>
            <Text size="xs" c="dimmed">Managing the team and roles is reserved for Super Admins. Giving any action also gives “view” for that area.</Text>
            {!draft.isSuperAdmin && (
              <Group>
                <AsyncButton disabled={!dirty} onClick={async () => { await api.put(`/roles/${draft.id}`, { name: draft.name, description: draft.description || null, permissions: draft.permissions }); ok('Role saved. Changes apply on each person’s next action.'); reload(); }}>Save role</AsyncButton>
                {dirty && <Button variant="subtle" onClick={() => setDraft(structuredClone(role))}>Discard changes</Button>}
              </Group>
            )}
          </Stack>
        </Card>
      </Group>
      <Modal opened={creating} onClose={() => setCreating(false)} title="New role">
        <Stack>
          <TextInput label="Role name" value={newName} onChange={(e) => setNewName(e.currentTarget.value)} />
          <AsyncButton disabled={newName.trim().length < 2} onClick={async () => { const r = await api.post<Role>('/roles', { name: newName.trim(), permissions: { dashboard: ['view'] } }); setCreating(false); reload(); setSelected(r.id); }}>Create</AsyncButton>
        </Stack>
      </Modal>
    </>
  );
}
