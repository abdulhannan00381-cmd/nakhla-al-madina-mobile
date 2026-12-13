import { useState } from 'react';
import { ActionIcon, Badge, Button, Group, Modal, SimpleGrid, Stack, Switch, Text, Textarea, TextInput } from '@mantine/core';
import { DateTimePicker } from '@mantine/dates';
import { useForm } from '@mantine/form';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { confirm, DataTable, fail, fmtDate, ok, PageHeader } from '../components/ui';
import { iso } from './coupons';

interface Campaign { id: number; name: string; description: string | null; startsAt: string | null; endsAt: string | null; isAvocado: boolean; coupons: { id: number; code: string; usedCount: number }[]; promotions: { id: number; name: string }[]; banners: { id: number; title: string }[] }
const blank = { name: '', description: '', startsAt: null as string | null, endsAt: null as string | null, isAvocado: false };

export default function Campaigns() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['campaigns'], queryFn: () => api.get<Campaign[]>('/campaigns') });
  const [edit, setEdit] = useState<Campaign | 'new' | null>(null);
  const form = useForm({ initialValues: blank });
  const open = (c: Campaign | 'new') => { setEdit(c); form.setValues(c === 'new' ? blank : { name: c.name, description: c.description ?? '', startsAt: c.startsAt, endsAt: c.endsAt, isAvocado: c.isAvocado }); };
  return (
    <>
      <PageHeader title="Campaigns" description="Group coupons, automatic discounts and banners for one promotion (e.g. Avocado season) so you can track it together." actions={can('promotions', 'create') && <Button leftSection={<IconPlus size={16} />} onClick={() => open('new')}>New campaign</Button>} />
      <DataTable rows={data} loading={isLoading} columns={[
        { key: 'n', title: 'Campaign', render: (c) => <><Text fw={600} size="sm">{c.name} {c.isAvocado && <Badge size="xs" variant="light">Avocado</Badge>}</Text><Text size="xs" c="dimmed">{c.description}</Text></> },
        { key: 'd', title: 'Dates', render: (c) => <Text size="sm">{c.startsAt ? fmtDate(c.startsAt, false) : 'Any time'} – {c.endsAt ? fmtDate(c.endsAt, false) : 'open'}</Text> },
        { key: 'x', title: 'Linked', render: (c) => <Text size="sm">{c.coupons.length} coupons ({c.coupons.reduce((s, x) => s + x.usedCount, 0)} uses) · {c.promotions.length} discounts · {c.banners.length} banners</Text> },
        { key: 'a', title: '', align: 'right', render: (c) => <Group gap={4} justify="flex-end">
          {can('promotions', 'edit') && <ActionIcon variant="subtle" aria-label="Edit" onClick={() => open(c)}><IconPencil size={16} /></ActionIcon>}
          {can('promotions', 'delete') && <ActionIcon variant="subtle" color="red" aria-label="Delete" onClick={() => confirm({ title: `Delete ${c.name}?`, message: 'Linked coupons, discounts and banners are kept but no longer grouped.', danger: true, onConfirm: async () => { await api.del(`/campaigns/${c.id}`); qc.invalidateQueries({ queryKey: ['campaigns'] }); } })}><IconTrash size={16} /></ActionIcon>}
        </Group> },
      ]} />
      <Modal opened={!!edit} onClose={() => setEdit(null)} title={edit === 'new' ? 'New campaign' : 'Edit campaign'}>
        <form onSubmit={form.onSubmit(async (v) => {
          const body = { ...v, description: v.description || null, startsAt: iso(v.startsAt), endsAt: iso(v.endsAt) };
          try { if (edit === 'new') await api.post('/campaigns', body); else if (edit) await api.put(`/campaigns/${edit.id}`, body); ok('Saved'); setEdit(null); qc.invalidateQueries({ queryKey: ['campaigns'] }); } catch (e) { fail(e); }
        })}>
          <Stack>
            <TextInput label="Name" required {...form.getInputProps('name')} />
            <Textarea label="Description" {...form.getInputProps('description')} />
            <SimpleGrid cols={2}>
              <DateTimePicker label="Starts" clearable value={form.values.startsAt} onChange={(d) => form.setFieldValue('startsAt', d)} />
              <DateTimePicker label="Ends" clearable value={form.values.endsAt} onChange={(d) => form.setFieldValue('endsAt', d)} />
            </SimpleGrid>
            <Switch label="Avocado campaign (shown in the Avocado report)" {...form.getInputProps('isAvocado', { type: 'checkbox' })} />
            <Button type="submit">Save</Button>
          </Stack>
        </form>
      </Modal>
    </>
  );
}
