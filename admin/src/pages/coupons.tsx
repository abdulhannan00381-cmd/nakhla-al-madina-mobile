import { useState } from 'react';
import { ActionIcon, Badge, Button, Group, Modal, NumberInput, Select, SimpleGrid, Stack, Switch, Text, TextInput } from '@mantine/core';
import { DateTimePicker } from '@mantine/dates';
import { useForm } from '@mantine/form';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { formatMoney, sumList } from '../money';
import { confirm, DataTable, fail, fmtDate, MoneyInput, ok, PageHeader } from '../components/ui';

export interface Discountish { type: string; value: number; currency: string | null; minSubtotalMinor: number | null; startsAt: string | null; endsAt: string | null; isActive: boolean; campaignId: number | null }
export const describeDiscount = (d: { type: string; value: number; currency: string | null }) =>
  d.type === 'PERCENT' ? `${(d.value / 100).toFixed(d.value % 100 ? 2 : 0)}% off` : d.type === 'FIXED' ? `${formatMoney(d.value, d.currency ?? 'AED')} off` : 'Free delivery';
export const liveState = (d: { isActive: boolean; startsAt: string | null; endsAt: string | null }) => {
  const now = Date.now();
  if (!d.isActive) return <Badge color="gray" variant="light">Off</Badge>;
  if (d.startsAt && new Date(d.startsAt).getTime() > now) return <Badge color="blue" variant="light">Starts {fmtDate(d.startsAt, false)}</Badge>;
  if (d.endsAt && new Date(d.endsAt).getTime() < now) return <Badge color="gray" variant="light">Ended</Badge>;
  return <Badge color="avocado" variant="light">Live</Badge>;
};
export const iso = (v: string | null) => (v ? new Date(v).toISOString() : null);

/** Fields shared by coupons and automatic discounts. Percent values are stored in basis points (1000 = 10%). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type LooseForm = { values: any; getInputProps: (path: string, opts?: { type?: 'checkbox' }) => any; setFieldValue: (path: any, value: any) => void };
export function DiscountFields({ form, campaigns }: { form: LooseForm; campaigns: { id: number; name: string }[] }) {
  const v = form.values;
  return (
    <>
      <SimpleGrid cols={2}>
        <Select label="Discount" allowDeselect={false} data={[{ value: 'PERCENT', label: 'Percentage' }, { value: 'FIXED', label: 'Fixed amount' }, { value: 'FREE_DELIVERY', label: 'Free delivery' }]} {...form.getInputProps('type')} />
        {v.type === 'PERCENT' && <NumberInput label="Percent off" suffix="%" min={0.01} max={100} decimalScale={2} value={v.value / 100} onChange={(n) => form.setFieldValue('value', Math.round(Number(n || 0) * 100))} />}
        {v.type === 'FIXED' && <MoneyInput label="Amount off" currency={v.currency ?? 'AED'} value={v.value} onChange={(m) => form.setFieldValue('value', m ?? 0)} />}
      </SimpleGrid>
      <SimpleGrid cols={2}>
        <Select label="Currency" description="Needed for fixed amounts and minimum spend" clearable data={['AED', 'OMR', 'QAR', 'BHD', 'KWD']} {...form.getInputProps('currency')} />
        <MoneyInput label="Minimum spend" currency={v.currency ?? 'AED'} placeholder="None" value={v.minSubtotalMinor} onChange={(m) => form.setFieldValue('minSubtotalMinor', m)} />
      </SimpleGrid>
      <SimpleGrid cols={2}>
        <DateTimePicker label="Starts" clearable placeholder="Now" value={v.startsAt} onChange={(d) => form.setFieldValue('startsAt', d)} />
        <DateTimePicker label="Ends" clearable placeholder="No end date" value={v.endsAt} onChange={(d) => form.setFieldValue('endsAt', d)} />
      </SimpleGrid>
      <Select label="Campaign" clearable data={campaigns.map((c) => ({ value: String(c.id), label: c.name }))} value={v.campaignId ? String(v.campaignId) : null} onChange={(x) => form.setFieldValue('campaignId', x ? Number(x) : null)} />
      <Switch label="Active" {...form.getInputProps('isActive', { type: 'checkbox' })} />
    </>
  );
}

interface Coupon extends Discountish { id: number; code: string; description: string | null; maxDiscountMinor: number | null; usageLimit: number | null; perCustomerLimit: number | null; usedCount: number; firstOrderOnly: boolean; campaign: { name: string } | null; discountGiven: { currency: string; amountMinor: number }[] }
const blank = { code: '', description: '', type: 'PERCENT', value: 1000, currency: 'AED' as string | null, minSubtotalMinor: null as number | null, maxDiscountMinor: null as number | null, usageLimit: null as number | null, perCustomerLimit: 1 as number | null, startsAt: null as string | null, endsAt: null as string | null, isActive: true, firstOrderOnly: false, campaignId: null as number | null };

export default function Coupons() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['coupons'], queryFn: () => api.get<Coupon[]>('/coupons') });
  const campaigns = useQuery({ queryKey: ['campaigns'], queryFn: () => api.get<{ id: number; name: string }[]>('/campaigns') });
  const [edit, setEdit] = useState<Coupon | 'new' | null>(null);
  const form = useForm({ initialValues: blank, validate: { code: (c) => (/^[A-Z0-9_-]{3,40}$/i.test(c) ? null : '3–40 letters, numbers, - or _') } });
  const open = (c: Coupon | 'new') => { setEdit(c); form.setValues(c === 'new' ? blank : { ...blank, ...c, description: c.description ?? '' }); };
  return (
    <>
      <PageHeader title="Coupons" description="Codes customers enter at checkout." actions={can('promotions', 'create') && <Button leftSection={<IconPlus size={16} />} onClick={() => open('new')}>New coupon</Button>} />
      <DataTable rows={data} loading={isLoading} columns={[
        { key: 'c', title: 'Code', render: (c) => <><Text fw={700} ff="monospace">{c.code}</Text><Text size="xs" c="dimmed">{c.description}</Text></> },
        { key: 'd', title: 'Discount', render: (c) => <Text size="sm">{describeDiscount(c)}{c.minSubtotalMinor ? ` · min ${formatMoney(c.minSubtotalMinor, c.currency ?? 'AED')}` : ''}{c.firstOrderOnly ? ' · first order' : ''}</Text> },
        { key: 'u', title: 'Used', render: (c) => <Text size="sm">{c.usedCount}{c.usageLimit ? ` / ${c.usageLimit}` : ''}</Text> },
        { key: 'g', title: 'Discount given', render: (c) => <Text size="sm">{c.discountGiven.length ? sumList(c.discountGiven) : '—'}</Text> },
        { key: 'cp', title: 'Campaign', render: (c) => c.campaign?.name ?? '—' },
        { key: 's', title: 'Status', render: liveState },
        { key: 'a', title: '', align: 'right', render: (c) => <Group gap={4} justify="flex-end">
          {can('promotions', 'edit') && <ActionIcon variant="subtle" aria-label="Edit" onClick={() => open(c)}><IconPencil size={16} /></ActionIcon>}
          {can('promotions', 'delete') && <ActionIcon variant="subtle" color="red" aria-label="Delete" onClick={() => confirm({ title: `Delete ${c.code}?`, message: 'Past orders keep their discount.', danger: true, onConfirm: async () => { await api.del(`/coupons/${c.id}`); qc.invalidateQueries({ queryKey: ['coupons'] }); } })}><IconTrash size={16} /></ActionIcon>}
        </Group> },
      ]} />
      <Modal opened={!!edit} onClose={() => setEdit(null)} title={edit === 'new' ? 'New coupon' : 'Edit coupon'} size="lg">
        <form onSubmit={form.onSubmit(async (v) => {
          const body = { ...v, code: v.code.toUpperCase(), description: v.description || null, startsAt: iso(v.startsAt), endsAt: iso(v.endsAt), currency: v.currency || null };
          try { if (edit === 'new') await api.post('/coupons', body); else if (edit) await api.put(`/coupons/${edit.id}`, body); ok('Saved'); setEdit(null); qc.invalidateQueries({ queryKey: ['coupons'] }); } catch (e) { fail(e); }
        })}>
          <Stack>
            <SimpleGrid cols={2}>
              <TextInput label="Code" required {...form.getInputProps('code')} onChange={(e) => form.setFieldValue('code', e.currentTarget.value.toUpperCase())} />
              <TextInput label="Internal description" {...form.getInputProps('description')} />
            </SimpleGrid>
            <DiscountFields form={form} campaigns={campaigns.data ?? []} />
            <SimpleGrid cols={3}>
              {form.values.type === 'PERCENT' && <MoneyInput label="Maximum discount" currency={form.values.currency ?? 'AED'} value={form.values.maxDiscountMinor} onChange={(m) => form.setFieldValue('maxDiscountMinor', m)} />}
              <NumberInput label="Total uses" placeholder="Unlimited" min={1} value={form.values.usageLimit ?? ''} onChange={(n) => form.setFieldValue('usageLimit', n === '' ? null : Number(n))} />
              <NumberInput label="Uses per customer" placeholder="Unlimited" min={1} value={form.values.perCustomerLimit ?? ''} onChange={(n) => form.setFieldValue('perCustomerLimit', n === '' ? null : Number(n))} />
            </SimpleGrid>
            <Switch label="First order only" {...form.getInputProps('firstOrderOnly', { type: 'checkbox' })} />
            <Button type="submit">Save</Button>
          </Stack>
        </form>
      </Modal>
    </>
  );
}
