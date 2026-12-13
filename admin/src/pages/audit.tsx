import { useState } from 'react';
import { Code, Group, Modal, ScrollArea, Select, SimpleGrid, Text, TextInput } from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { useDebouncedValue } from '@mantine/hooks';
import { useQuery } from '@tanstack/react-query';
import { IconSearch } from '@tabler/icons-react';
import { api } from '../api';
import { DataTable, fmtDate, humanize, PageHeader } from '../components/ui';

interface Entry { id: number; adminUserId: number | null; actorEmail: string | null; action: string; entity: string; entityId: string | null; before: unknown; after: unknown; ip: string | null; createdAt: string }
const ENTITIES = ['product', 'variant', 'price_schedule', 'category', 'media', 'order', 'order_note', 'customer', 'customer_group', 'review', 'coupon', 'promotion', 'campaign', 'banner', 'notification', 'home_section', 'page', 'text', 'setting', 'country', 'delivery_zone', 'admin_user', 'role', 'report'];

export default function Audit() {
  const [q, setQ] = useState('');
  const [dq] = useDebouncedValue(q, 300);
  const [entity, setEntity] = useState<string | null>(null);
  const [admin, setAdmin] = useState<string | null>(null);
  const [dates, setDates] = useState<[string | null, string | null]>([null, null]);
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<Entry | null>(null);
  const team = useQuery({ queryKey: ['team'], queryFn: () => api.get<{ id: number; name: string }[]>('/team'), retry: false });
  const params = { q: dq || undefined, entity: entity ?? undefined, adminUserId: admin ?? undefined, from: dates[0] ?? undefined, to: dates[1] ?? undefined, page };
  const { data, isLoading } = useQuery({ queryKey: ['audit', params], queryFn: () => api.get<{ items: Entry[]; total: number }>('/audit', params) });
  return (
    <>
      <PageHeader title="Activity log" description="Every change made in this dashboard: who, what, when, and the values before and after. Entries cannot be edited or deleted." />
      <Group mb="md">
        <TextInput leftSection={<IconSearch size={16} />} placeholder="Email, action or ID" value={q} onChange={(e) => { setQ(e.currentTarget.value); setPage(1); }} w={220} />
        <Select placeholder="Everything" clearable searchable data={ENTITIES.map((e) => ({ value: e, label: humanize(e) }))} value={entity} onChange={(v) => { setEntity(v); setPage(1); }} w={190} />
        {team.data && <Select placeholder="Anyone" clearable data={team.data.map((t) => ({ value: String(t.id), label: t.name }))} value={admin} onChange={(v) => { setAdmin(v); setPage(1); }} w={180} />}
        <DatePickerInput type="range" placeholder="Any date" clearable value={dates} onChange={(v) => { setDates(v as [string | null, string | null]); setPage(1); }} w={250} />
      </Group>
      <DataTable rows={data?.items} loading={isLoading} total={data?.total} page={page} pageSize={50} onPage={setPage} onRowClick={setOpen} columns={[
        { key: 'w', title: 'When', render: (e) => <Text size="sm">{fmtDate(e.createdAt)}</Text> },
        { key: 'a', title: 'Who', render: (e) => <Text size="sm">{e.actorEmail ?? 'System'}</Text> },
        { key: 'x', title: 'Action', render: (e) => <Text size="sm">{humanize(e.action)} · {humanize(e.entity)}{e.entityId ? ` #${e.entityId}` : ''}</Text> },
      ]} />
      <Modal opened={!!open} onClose={() => setOpen(null)} title={open ? `${humanize(open.action)} · ${humanize(open.entity)}${open.entityId ? ` #${open.entityId}` : ''}` : ''} size="xl">
        {open && (
          <>
            <Text size="sm" c="dimmed" mb="sm">{open.actorEmail ?? 'System'} · {fmtDate(open.createdAt)}{open.ip ? ` · ${open.ip}` : ''}</Text>
            <SimpleGrid cols={2}>
              <div><Text fw={600} size="sm">Before</Text><ScrollArea h={380}><Code block>{open.before == null ? '—' : JSON.stringify(open.before, null, 2)}</Code></ScrollArea></div>
              <div><Text fw={600} size="sm">After</Text><ScrollArea h={380}><Code block>{open.after == null ? '—' : JSON.stringify(open.after, null, 2)}</Code></ScrollArea></div>
            </SimpleGrid>
          </>
        )}
      </Modal>
    </>
  );
}
