import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Badge, Button, CopyButton, Group, Menu, Modal, Select, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { useForm } from '@mantine/form';
import { useDebouncedValue } from '@mantine/hooks';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconDownload, IconPlus, IconSearch } from '@tabler/icons-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { sumList } from '../money';
import { DataTable, fail, fmtDate, PageHeader, type Column } from '../components/ui';

interface Row { id: number; name: string; email: string; phone: string | null; isActive: boolean; group: { id: number; name: string } | null; countryCode: string | null; createdAt: string; lastLoginAt: string | null; orders: number; ltv: { currency: string; amountMinor: number }[] }

export function TempPasswordAlert({ password, onClose }: { password: string | null; onClose: () => void }) {
  return (
    <Modal opened={!!password} onClose={onClose} title="Temporary password">
      <Stack>
        <Text size="sm">Share this password privately (not by email together with the username). It is shown only once, and a new one must be chosen at the next sign-in.</Text>
        <Group>
          <TextInput value={password ?? ''} readOnly ff="monospace" style={{ flex: 1 }} />
          <CopyButton value={password ?? ''}>{({ copied, copy }) => <Button onClick={copy}>{copied ? 'Copied' : 'Copy'}</Button>}</CopyButton>
        </Group>
        <Button variant="default" onClick={onClose}>Done</Button>
      </Stack>
    </Modal>
  );
}

export default function Customers() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [dq] = useDebouncedValue(q, 250);
  const [groupId, setGroupId] = useState<string | null>(null);
  const [status, setStatus] = useState('all');
  const [sort, setSort] = useState('-createdAt');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [tempPw, setTempPw] = useState<string | null>(null);
  const params = { q: dq, groupId: groupId ?? undefined, status, sort, page, pageSize: 25 };
  const { data, isLoading } = useQuery({ queryKey: ['customers', params], queryFn: () => api.get<{ total: number; items: Row[] }>('/customers', params) });
  const groups = useQuery({ queryKey: ['customer-groups'], queryFn: () => api.get<{ id: number; name: string }[]>('/customer-groups') });
  const form = useForm({ initialValues: { name: '', email: '', phone: '', groupId: null as string | null, notes: '' }, validate: { name: (v) => (v.trim().length < 2 ? 'Enter a name' : null), email: (v) => (/^\S+@\S+\.\S+$/.test(v) ? null : 'Enter a valid email') } });

  const columns: Column<Row>[] = [
    { key: 'n', title: 'Customer', render: (c) => <><Text size="sm" fw={600}>{c.name} {!c.isActive && <Badge size="xs" color="red">Disabled</Badge>}</Text><Text size="xs" c="dimmed">{c.email}{c.phone ? ` · ${c.phone}` : ''}</Text></> },
    { key: 'g', title: 'Group', render: (c) => (c.group ? <Badge variant="light" color={c.group.name === 'Wholesale' ? 'mango' : 'gray'}>{c.group.name}</Badge> : '—') },
    { key: 'o', title: 'Orders', align: 'right', render: (c) => c.orders },
    { key: 'l', title: 'Spent', align: 'right', render: (c) => <Text size="sm">{c.ltv.length ? sumList(c.ltv) : '—'}</Text> },
    { key: 'j', title: 'Joined', render: (c) => <Text size="sm">{fmtDate(c.createdAt, false)}</Text> },
    { key: 'last', title: 'Last sign-in', render: (c) => <Text size="sm" c="dimmed">{fmtDate(c.lastLoginAt)}</Text> },
  ];

  return (
    <>
      <PageHeader
        title="Customers"
        description="People with an account in the app. Create accounts here for wholesale buyers."
        actions={
          <>
            {can('customers', 'export') && (
              <Menu>
                <Menu.Target><Button variant="default" leftSection={<IconDownload size={16} />}>Export</Button></Menu.Target>
                <Menu.Dropdown>
                  <Menu.Item onClick={() => api.download('/customers-export', { ...params, page: undefined, format: 'csv' }, 'customers.csv').catch(fail)}>CSV</Menu.Item>
                  <Menu.Item onClick={() => api.download('/customers-export', { ...params, page: undefined, format: 'xlsx' }, 'customers.xlsx').catch(fail)}>Excel</Menu.Item>
                </Menu.Dropdown>
              </Menu>
            )}
            {can('customers', 'create') && <Button leftSection={<IconPlus size={16} />} onClick={() => setCreating(true)}>New customer</Button>}
          </>
        }
      />
      <Group mb="md">
        <TextInput leftSection={<IconSearch size={16} />} placeholder="Name, email or phone" value={q} onChange={(e) => { setQ(e.currentTarget.value); setPage(1); }} w={280} />
        <Select placeholder="All groups" clearable w={180} value={groupId} onChange={(v) => { setGroupId(v); setPage(1); }} data={(groups.data ?? []).map((g) => ({ value: String(g.id), label: g.name }))} />
        <Select w={150} value={status} onChange={(v) => setStatus(v ?? 'all')} data={[{ value: 'all', label: 'All' }, { value: 'active', label: 'Active' }, { value: 'inactive', label: 'Disabled' }]} />
        <Select w={190} value={sort} onChange={(v) => setSort(v ?? '-createdAt')} data={[{ value: '-createdAt', label: 'Newest first' }, { value: 'createdAt', label: 'Oldest first' }, { value: 'name', label: 'Name' }, { value: '-lastLoginAt', label: 'Recently active' }]} />
      </Group>
      <DataTable columns={columns} rows={data?.items} loading={isLoading} total={data?.total} page={page} pageSize={25} onPage={setPage} onRowClick={(c) => navigate(`/customers/${c.id}`)} />
      <Modal opened={creating} onClose={() => setCreating(false)} title="New customer account">
        <form onSubmit={form.onSubmit(async (v) => {
          try {
            const r = await api.post<{ id: number; temporaryPassword: string }>('/customers', { ...v, phone: v.phone || null, notes: v.notes || null, groupId: v.groupId ? Number(v.groupId) : null });
            setCreating(false);
            form.reset();
            setTempPw(r.temporaryPassword);
            qc.invalidateQueries({ queryKey: ['customers'] });
          } catch (e) { fail(e); }
        })}>
          <Stack>
            <Alert color="blue" p="xs">A temporary password is created. The customer signs in with it and chooses their own.</Alert>
            <TextInput label="Name" required {...form.getInputProps('name')} />
            <TextInput label="Email" required {...form.getInputProps('email')} />
            <TextInput label="Phone" {...form.getInputProps('phone')} />
            <Select label="Group" clearable placeholder="Default group" data={(groups.data ?? []).map((g) => ({ value: String(g.id), label: g.name }))} {...form.getInputProps('groupId')} />
            <Textarea label="Internal notes" {...form.getInputProps('notes')} />
            <Button type="submit">Create account</Button>
          </Stack>
        </form>
      </Modal>
      <TempPasswordAlert password={tempPw} onClose={() => setTempPw(null)} />
    </>
  );
}
