import { useEffect, useState } from 'react';
import { Alert, Button, Group, Modal, Paper, Select, SimpleGrid, Stack, Text, Textarea, TextInput, MultiSelect } from '@mantine/core';
import { DateTimePicker } from '@mantine/dates';
import { useForm } from '@mantine/form';
import { useDebouncedValue } from '@mantine/hooks';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconBell, IconPlus } from '@tabler/icons-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { confirm, DataTable, fail, fmtDate, ok, PageHeader, StatusBadge } from '../components/ui';
import { LinkPicker } from '../components/LinkPicker';
import { iso } from './coupons';

interface N { id: number; title: string; body: string; kind: string; audience: string; linkType: string; linkValue: string | null; status: string; scheduledAt: string | null; sentAt: string | null; targetCount: number; successCount: number; failureCount: number; pushProviderNote: string | null; createdAt: string }
const KINDS = [{ value: 'offer', label: 'Offer' }, { value: 'new_product', label: 'New product' }, { value: 'avocado', label: 'Avocado' }, { value: 'announcement', label: 'Announcement' }];

function audienceLabel(a: string, groups: { code: string; name: string }[], countries: { code: string; name: string }[]) {
  if (a === 'all') return 'Everyone (opted in)';
  if (a === 'has_orders') return 'Customers who have ordered';
  if (a === 'no_orders') return 'Customers who have not ordered yet';
  if (a.startsWith('group:')) return `Group: ${groups.find((g) => g.code === a.slice(6))?.name ?? a.slice(6)}`;
  if (a.startsWith('country:')) return `Country: ${countries.find((c) => c.code === a.slice(8))?.name ?? a.slice(8)}`;
  if (a.startsWith('customers:')) return `${a.slice(10).split(',').length} selected customers`;
  return a;
}

export default function Notifications() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['notifications'], queryFn: () => api.get<{ pushConfigured: boolean; items: N[] }>('/notifications') });
  const groups = useQuery({ queryKey: ['customer-groups'], queryFn: () => api.get<{ code: string; name: string }[]>('/customer-groups') });
  const countries = useQuery({ queryKey: ['countries'], queryFn: () => api.get<{ code: string; name: string }[]>('/countries') });
  const [edit, setEdit] = useState<N | 'new' | null>(null);
  const [custSearch, setCustSearch] = useState('');
  const [dcs] = useDebouncedValue(custSearch, 250);
  const custs = useQuery({ queryKey: ['customers', 'pick', dcs], queryFn: () => api.get<{ items: { id: number; name: string; email: string }[] }>('/customers', { q: dcs, pageSize: 30 }), enabled: !!edit });
  const form = useForm({ initialValues: { title: '', body: '', kind: 'offer', audienceType: 'all', audienceValue: '' as string, customerIds: [] as string[], linkType: 'NONE', linkValue: null as string | null, scheduledAt: null as string | null } });
  const v = form.values;
  const audience = v.audienceType === 'group' ? `group:${v.audienceValue}` : v.audienceType === 'country' ? `country:${v.audienceValue}` : v.audienceType === 'customers' ? `customers:${v.customerIds.join(',')}` : v.audienceType;
  const [preview, setPreview] = useState<{ customers: number; devices: number } | null>(null);
  const [daudience] = useDebouncedValue(audience, 300);
  useEffect(() => {
    if (!edit) return;
    api.post<{ customers: number; devices: number }>('/notifications/audience-preview', { audience: daudience }).then(setPreview).catch(() => setPreview(null));
  }, [daudience, edit]);

  const open = (n: N | 'new') => {
    setEdit(n);
    if (n === 'new') return form.reset();
    const [t, val] = n.audience.includes(':') ? n.audience.split(':') : [n.audience, ''];
    form.setValues({ title: n.title, body: n.body, kind: n.kind, audienceType: t, audienceValue: t === 'customers' ? '' : val, customerIds: t === 'customers' ? val.split(',') : [], linkType: n.linkType, linkValue: n.linkValue, scheduledAt: n.scheduledAt });
  };
  const submit = async (action: 'draft' | 'schedule' | 'send_now') => {
    const body = { title: v.title, body: v.body, kind: v.kind, audience, linkType: v.linkType, linkValue: v.linkType === 'NONE' ? null : v.linkValue, scheduledAt: action === 'schedule' ? iso(v.scheduledAt) : null, action };
    try {
      if (edit === 'new') await api.post('/notifications', body); else if (edit) await api.put(`/notifications/${edit.id}`, body);
      ok(action === 'send_now' ? 'Sending now' : action === 'schedule' ? 'Scheduled' : 'Draft saved');
      setEdit(null);
      qc.invalidateQueries({ queryKey: ['notifications'] });
    } catch (e) { fail(e); }
  };
  const valid = v.title.trim() && v.body.trim() && (v.audienceType !== 'customers' || v.customerIds.length) && (!['group', 'country'].includes(v.audienceType) || v.audienceValue);

  return (
    <>
      <PageHeader title="Push notifications" description="Send messages to customers' phones. Every message also appears in the in-app inbox. Marketing messages go only to customers who allowed them." actions={can('notifications', 'create') && <Button leftSection={<IconPlus size={16} />} onClick={() => open('new')}>New notification</Button>} />
      {data && !data.pushConfigured && <Alert color="yellow" mb="md" icon={<IconBell size={18} />}>Push is not configured on the server yet (Firebase), so messages go to the in-app inbox only. See Store settings → Integrations.</Alert>}
      <DataTable rows={data?.items} loading={isLoading} onRowClick={(n) => ['DRAFT', 'SCHEDULED'].includes(n.status) && can('notifications', 'edit') && open(n)} columns={[
        { key: 't', title: 'Message', render: (n) => <><Text fw={600} size="sm">{n.title}</Text><Text size="xs" c="dimmed" lineClamp={1}>{n.body}</Text></> },
        { key: 'a', title: 'Audience', render: (n) => <Text size="sm">{audienceLabel(n.audience, groups.data ?? [], countries.data ?? [])}</Text> },
        { key: 's', title: 'Status', render: (n) => <StatusBadge status={n.status} /> },
        { key: 'w', title: 'When', render: (n) => <Text size="sm">{fmtDate(n.sentAt ?? n.scheduledAt ?? n.createdAt)}</Text> },
        { key: 'r', title: 'Delivered', render: (n) => (n.status === 'SENT' ? <Text size="sm">{n.targetCount} customers · {n.successCount} devices{n.failureCount ? ` · ${n.failureCount} failed` : ''}</Text> : '—') },
        { key: 'x', title: '', align: 'right', render: (n) => (
          <Group gap={4} justify="flex-end" onClick={(e) => e.stopPropagation()}>
            {n.status === 'SCHEDULED' && can('notifications', 'edit') && <Button size="xs" variant="subtle" onClick={async () => { await api.post(`/notifications/${n.id}/cancel`); qc.invalidateQueries({ queryKey: ['notifications'] }); }}>Cancel</Button>}
            {['DRAFT', 'CANCELLED'].includes(n.status) && can('notifications', 'delete') && <Button size="xs" variant="subtle" color="red" onClick={() => confirm({ title: 'Delete?', message: 'Delete this notification?', danger: true, onConfirm: async () => { await api.del(`/notifications/${n.id}`); qc.invalidateQueries({ queryKey: ['notifications'] }); } })}>Delete</Button>}
          </Group>
        ) },
      ]} />
      <Modal opened={!!edit} onClose={() => setEdit(null)} title="Notification" size="lg">
        <Stack>
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <Stack>
              <TextInput label="Title" maxLength={120} required {...form.getInputProps('title')} />
              <Textarea label="Message" maxLength={400} autosize minRows={3} required {...form.getInputProps('body')} />
              <Select label="Type" allowDeselect={false} data={KINDS} {...form.getInputProps('kind')} />
            </Stack>
            <Paper withBorder p="md" bg="var(--nk-tile)">
              <Text size="xs" c="dimmed" mb={6}>Preview</Text>
              <Paper p="sm" shadow="xs">
                <Group gap={6}><IconBell size={14} /><Text size="xs" fw={700}>Nakhla Al Madina</Text></Group>
                <Text size="sm" fw={700} mt={4}>{v.title || 'Title'}</Text>
                <Text size="sm">{v.body || 'Your message'}</Text>
              </Paper>
            </Paper>
          </SimpleGrid>
          <Group grow align="flex-end">
            <Select label="Send to" allowDeselect={false} value={v.audienceType} onChange={(t) => form.setValues({ audienceType: t ?? 'all', audienceValue: '' })} data={[{ value: 'all', label: 'Everyone' }, { value: 'has_orders', label: 'Customers who ordered' }, { value: 'no_orders', label: 'Customers who never ordered' }, { value: 'group', label: 'A customer group' }, { value: 'country', label: 'A country' }, { value: 'customers', label: 'Specific customers' }]} />
            {v.audienceType === 'group' && <Select label="Group" data={(groups.data ?? []).map((g) => ({ value: g.code, label: g.name }))} {...form.getInputProps('audienceValue')} />}
            {v.audienceType === 'country' && <Select label="Country" data={(countries.data ?? []).map((c) => ({ value: c.code, label: c.name }))} {...form.getInputProps('audienceValue')} />}
          </Group>
          {v.audienceType === 'customers' && <MultiSelect label="Customers" searchable searchValue={custSearch} onSearchChange={setCustSearch} data={[...new Map([...(custs.data?.items ?? []).map((c) => [String(c.id), `${c.name} (${c.email})`] as [string, string]), ...v.customerIds.map((id) => [id, (custs.data?.items.find((c) => String(c.id) === id)?.name) ?? `Customer #${id}`] as [string, string])])].map(([value, label]) => ({ value, label }))} {...form.getInputProps('customerIds')} />}
          {preview && <Text size="sm" c="dimmed">Reaches {preview.customers} customers ({preview.devices} devices with notifications on).</Text>}
          <LinkPicker type={v.linkType} value={v.linkValue} onChange={(t, val) => form.setValues({ linkType: t, linkValue: val })} />
          <DateTimePicker label="Send later at" clearable placeholder="Choose a time to schedule" minDate={new Date()} value={v.scheduledAt} onChange={(d) => form.setFieldValue('scheduledAt', d)} />
          <Group justify="flex-end">
            <Button variant="default" disabled={!valid} onClick={() => submit('draft')}>Save draft</Button>
            {v.scheduledAt ? <Button disabled={!valid} onClick={() => submit('schedule')}>Schedule</Button> : <Button disabled={!valid} onClick={() => confirm({ title: 'Send now?', message: `This goes to ${preview?.customers ?? 'the selected'} customers right away.`, confirmLabel: 'Send', onConfirm: () => submit('send_now') })}>Send now</Button>}
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
