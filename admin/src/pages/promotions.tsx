import { useState } from 'react';
import { ActionIcon, Button, Group, Modal, NumberInput, Select, Stack, Switch, Text, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { formatMoney } from '../money';
import { confirm, DataTable, fail, ok, PageHeader } from '../components/ui';
import { describeDiscount, DiscountFields, iso, liveState, type Discountish } from './coupons';

interface Promo extends Discountish { id: number; name: string; categoryId: number | null; avocadoOnly: boolean; priority: number }
const blank = { name: '', type: 'PERCENT', value: 1000, currency: 'AED' as string | null, minSubtotalMinor: null as number | null, categoryId: null as number | null, avocadoOnly: false, startsAt: null as string | null, endsAt: null as string | null, isActive: true, priority: 0, campaignId: null as number | null };

export default function Promotions() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['promotions'], queryFn: () => api.get<Promo[]>('/promotions') });
  const campaigns = useQuery({ queryKey: ['campaigns'], queryFn: () => api.get<{ id: number; name: string }[]>('/campaigns') });
  const cats = useQuery({ queryKey: ['categories'], queryFn: () => api.get<{ id: number; name: string }[]>('/categories') });
  const [edit, setEdit] = useState<Promo | 'new' | null>(null);
  const form = useForm({ initialValues: blank });
  const open = (p: Promo | 'new') => { setEdit(p); form.setValues(p === 'new' ? blank : { ...blank, ...p }); };
  const catName = (id: number | null) => cats.data?.find((c) => c.id === id)?.name;
  return (
    <>
      <PageHeader title="Automatic discounts" description="Applied in the cart without a code. When several apply, the one giving the biggest saving is used; a coupon is then applied to the remaining amount." actions={can('promotions', 'create') && <Button leftSection={<IconPlus size={16} />} onClick={() => open('new')}>New discount</Button>} />
      <DataTable rows={data} loading={isLoading} columns={[
        { key: 'n', title: 'Name', render: (p) => <Text fw={600} size="sm">{p.name}</Text> },
        { key: 'd', title: 'Discount', render: (p) => <Text size="sm">{describeDiscount(p)}{p.minSubtotalMinor ? ` over ${formatMoney(p.minSubtotalMinor, p.currency ?? 'AED')}` : ''}</Text> },
        { key: 'on', title: 'Applies to', render: (p) => <Text size="sm">{p.avocadoOnly ? 'Avocado products' : p.categoryId ? catName(p.categoryId) : 'Whole cart'}</Text> },
        { key: 's', title: 'Status', render: liveState },
        { key: 'a', title: '', align: 'right', render: (p) => <Group gap={4} justify="flex-end">
          {can('promotions', 'edit') && <ActionIcon variant="subtle" aria-label="Edit" onClick={() => open(p)}><IconPencil size={16} /></ActionIcon>}
          {can('promotions', 'delete') && <ActionIcon variant="subtle" color="red" aria-label="Delete" onClick={() => confirm({ title: `Delete ${p.name}?`, message: 'It stops applying immediately.', danger: true, onConfirm: async () => { await api.del(`/promotions/${p.id}`); qc.invalidateQueries({ queryKey: ['promotions'] }); } })}><IconTrash size={16} /></ActionIcon>}
        </Group> },
      ]} />
      <Modal opened={!!edit} onClose={() => setEdit(null)} title={edit === 'new' ? 'New automatic discount' : 'Edit discount'} size="lg">
        <form onSubmit={form.onSubmit(async (v) => {
          const body = { ...v, startsAt: iso(v.startsAt), endsAt: iso(v.endsAt), currency: v.currency || null };
          try { if (edit === 'new') await api.post('/promotions', body); else if (edit) await api.put(`/promotions/${edit.id}`, body); ok('Saved'); setEdit(null); qc.invalidateQueries({ queryKey: ['promotions'] }); } catch (e) { fail(e); }
        })}>
          <Stack>
            <TextInput label="Name" description="Shown to customers in the cart, e.g. ‘Avocado week: 10% off’" required {...form.getInputProps('name')} />
            <DiscountFields form={form} campaigns={campaigns.data ?? []} />
            <Switch label="Only avocado products" {...form.getInputProps('avocadoOnly', { type: 'checkbox' })} />
            {!form.values.avocadoOnly && <Select label="Only this category" clearable placeholder="Whole cart" data={(cats.data ?? []).map((c) => ({ value: String(c.id), label: c.name }))} value={form.values.categoryId ? String(form.values.categoryId) : null} onChange={(x) => form.setFieldValue('categoryId', x ? Number(x) : null)} />}
            <NumberInput label="Priority" description="Used only to break ties between equal discounts" min={0} max={1000} {...form.getInputProps('priority')} />
            <Button type="submit">Save</Button>
          </Stack>
        </form>
      </Modal>
    </>
  );
}
