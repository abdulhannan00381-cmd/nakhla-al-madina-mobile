import { useEffect, useState } from 'react';
import { Accordion, ActionIcon, Alert, Badge, Button, Card, Chip, Group, Modal, NumberInput, Radio, SimpleGrid, Stack, Switch, TagsInput, Text, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { AsyncButton, confirm, fail, fmtDate, Loading, MoneyInput, ok, PageHeader } from '../components/ui';

interface Zone { id: number; countryCode: string; name: string; cities: string; deliveryFeeMinor: number | null; slots: string[]; leadDays: number; maxDaysAhead: number; weekdays: number[]; isActive: boolean }
interface Country { code: string; name: string; isEnabled: boolean; localCurrency: string; localMinorUnit: number; pricingMode: string; exchangeRateMicros: number | null; exchangeRateApprovedAt: string | null; deliveryFeeMinor: number; freeDeliveryThresholdMinor: number | null; minOrderMinor: number; taxRateBps: number; taxLabel: string; taxInclusive: boolean; taxOnDelivery: boolean; deliveryEstimate: string | null; codEnabled: boolean; cardEnabled: boolean; zones: Zone[] }
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const rateText = (micros: number) => (micros / 1_000_000).toFixed(6).replace(/0+$/, '').replace(/\.$/, '');

function ZoneModal({ country, zone, onClose }: { country: Country; zone: Zone | 'new' | null; onClose: () => void }) {
  const qc = useQueryClient();
  const cur = country.pricingMode === 'LOCAL' ? country.localCurrency : 'AED';
  const form = useForm({ initialValues: { name: '', cities: [] as string[], deliveryFeeMinor: null as number | null, slots: [] as string[], leadDays: 0 as number | string, maxDaysAhead: 7 as number | string, weekdays: ['0', '1', '2', '3', '4', '5', '6'], isActive: true } });
  useEffect(() => {
    if (zone && zone !== 'new') form.setValues({ name: zone.name, cities: zone.cities.split(',').map((c) => c.trim()).filter(Boolean), deliveryFeeMinor: zone.deliveryFeeMinor, slots: zone.slots, leadDays: zone.leadDays, maxDaysAhead: zone.maxDaysAhead, weekdays: zone.weekdays.map(String), isActive: zone.isActive });
    else if (zone === 'new') form.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zone]);
  return (
    <Modal opened={!!zone} onClose={onClose} title={`${zone === 'new' ? 'New' : 'Edit'} delivery zone · ${country.name}`} size="lg">
      <form onSubmit={form.onSubmit(async (v) => {
        const body = { ...v, cities: v.cities.join(', '), leadDays: Number(v.leadDays), maxDaysAhead: Number(v.maxDaysAhead), weekdays: v.weekdays.map(Number).sort() };
        try { if (zone === 'new') await api.post(`/countries/${country.code}/zones`, body); else if (zone) await api.put(`/zones/${zone.id}`, body); ok('Saved'); onClose(); qc.invalidateQueries({ queryKey: ['countries'] }); } catch (e) { fail(e); }
      })}>
        <Stack>
          <TextInput label="Zone name" placeholder="e.g. Dubai" required {...form.getInputProps('name')} />
          <TagsInput label="Cities / areas" description="Customers pick one of these at checkout. Press Enter after each." {...form.getInputProps('cities')} />
          <MoneyInput label="Delivery fee for this zone" description={`Leave empty to use the country fee. In ${cur}.`} currency={cur} value={form.values.deliveryFeeMinor} onChange={(m) => form.setFieldValue('deliveryFeeMinor', m)} />
          <TagsInput label="Delivery time slots" description="Format HH:MM-HH:MM, e.g. 09:00-13:00. Leave empty if customers don’t choose a slot." {...form.getInputProps('slots')} />
          <Group grow>
            <NumberInput label="Earliest delivery (days after order)" min={0} max={14} {...form.getInputProps('leadDays')} />
            <NumberInput label="Latest delivery (days ahead)" min={1} max={30} {...form.getInputProps('maxDaysAhead')} />
          </Group>
          <div>
            <Text size="sm" fw={500} mb={4}>Delivery days</Text>
            <Chip.Group multiple value={form.values.weekdays} onChange={(v) => form.setFieldValue('weekdays', v)}>
              <Group gap={6}>{DAYS.map((d, i) => <Chip key={d} value={String(i)} size="sm">{d}</Chip>)}</Group>
            </Chip.Group>
          </div>
          <Switch label="Active" {...form.getInputProps('isActive', { type: 'checkbox' })} />
          <Button type="submit">Save zone</Button>
        </Stack>
      </form>
    </Modal>
  );
}

function CountryCard({ c, editable }: { c: Country; editable: boolean }) {
  const qc = useQueryClient();
  const [v, setV] = useState(c);
  const [zone, setZone] = useState<Zone | 'new' | null>(null);
  const [rate, setRate] = useState(c.exchangeRateMicros ? rateText(c.exchangeRateMicros) : '');
  useEffect(() => { setV(c); setRate(c.exchangeRateMicros ? rateText(c.exchangeRateMicros) : ''); }, [c]);
  const set = (p: Partial<Country>) => setV((x) => ({ ...x, ...p }));
  const cur = v.pricingMode === 'LOCAL' ? v.localCurrency : 'AED';
  const refresh = () => qc.invalidateQueries({ queryKey: ['countries'] });
  return (
    <Stack>
      <SimpleGrid cols={{ base: 1, md: 2 }}>
        <Stack>
          <Switch label="Customers in this country can order" checked={v.isEnabled} onChange={(e) => set({ isEnabled: e.currentTarget.checked })} disabled={!editable} />
          <TextInput label="Country name" value={v.name} onChange={(e) => set({ name: e.currentTarget.value })} disabled={!editable} />
          {c.localCurrency !== 'AED' && (
            <Radio.Group label="Prices shown in" value={v.pricingMode} onChange={(m) => set({ pricingMode: m })}>
              <Stack gap={6} mt={6}>
                <Radio value="AED" label="AED (UAE dirham) — no conversion" disabled={!editable} />
                <Radio value="LOCAL" label={`${c.localCurrency} — product ${c.localCurrency} prices where set, otherwise converted at the approved rate`} disabled={!editable} />
              </Stack>
            </Radio.Group>
          )}
          <Group grow>
            <MoneyInput label="Delivery fee" currency={cur} value={v.deliveryFeeMinor} onChange={(m) => set({ deliveryFeeMinor: m ?? 0 })} disabled={!editable} />
            <MoneyInput label="Free delivery from" placeholder="Never free" currency={cur} value={v.freeDeliveryThresholdMinor} onChange={(m) => set({ freeDeliveryThresholdMinor: m })} disabled={!editable} />
          </Group>
          <MoneyInput label="Minimum order" currency={cur} value={v.minOrderMinor} onChange={(m) => set({ minOrderMinor: m ?? 0 })} disabled={!editable} />
          <TextInput label="Delivery time shown to customers" placeholder="e.g. Next-day delivery" value={v.deliveryEstimate ?? ''} onChange={(e) => set({ deliveryEstimate: e.currentTarget.value || null })} disabled={!editable} />
        </Stack>
        <Stack>
          <Alert color="yellow" p="xs">Tax is 0% until you set it. Enter the rate your accountant confirms — the system does not assume any tax rule.</Alert>
          <Group grow>
            <NumberInput label="Tax rate" suffix="%" min={0} max={50} decimalScale={2} value={v.taxRateBps / 100} onChange={(n) => set({ taxRateBps: Math.round(Number(n || 0) * 100) })} disabled={!editable} />
            <TextInput label="Tax name" value={v.taxLabel} onChange={(e) => set({ taxLabel: e.currentTarget.value })} disabled={!editable} />
          </Group>
          <Switch label="Prices already include tax" checked={v.taxInclusive} onChange={(e) => set({ taxInclusive: e.currentTarget.checked })} disabled={!editable} />
          <Switch label="Charge tax on the delivery fee" checked={v.taxOnDelivery} onChange={(e) => set({ taxOnDelivery: e.currentTarget.checked })} disabled={!editable} />
          <Text fw={600} size="sm" mt="sm">Payment methods</Text>
          <Switch label="Cash on delivery" checked={v.codEnabled} onChange={(e) => set({ codEnabled: e.currentTarget.checked })} disabled={!editable} />
          <Switch label="Card (when card payments are set up)" checked={v.cardEnabled} onChange={(e) => set({ cardEnabled: e.currentTarget.checked })} disabled={!editable} />
        </Stack>
      </SimpleGrid>
      {editable && (
        <Group>
          <AsyncButton onClick={async () => {
            const { code: _c, localCurrency: _l, localMinorUnit: _m, exchangeRateMicros: _e, exchangeRateApprovedAt: _a, zones: _z, ...body } = v;
            await api.put(`/countries/${c.code}`, body); ok('Saved'); refresh();
          }}>Save {c.name}</AsyncButton>
        </Group>
      )}

      {c.localCurrency !== 'AED' && (
        <Card withBorder>
          <Text fw={700}>Exchange rate (AED → {c.localCurrency})</Text>
          <Text size="sm" c="dimmed" mb="sm">Used only when prices are shown in {c.localCurrency} and a product has no {c.localCurrency} price of its own. No rate is ever filled in automatically.{c.exchangeRateApprovedAt ? ` Approved ${fmtDate(c.exchangeRateApprovedAt)}.` : ' No rate approved.'}</Text>
          <Group align="flex-end">
            <TextInput label={`1 AED = ? ${c.localCurrency}`} value={rate} onChange={(e) => setRate(e.currentTarget.value.replace(/[^\d.]/g, ''))} w={200} disabled={!editable} />
            {editable && <Button variant="light" disabled={!/^\d+(\.\d{1,6})?$/.test(rate) || Number(rate) <= 0} onClick={() => confirm({ title: 'Approve exchange rate?', message: `1 AED = ${rate} ${c.localCurrency}. Converted prices are rounded to ${c.localMinorUnit} decimals. This is recorded in the audit log under your name.`, confirmLabel: 'Approve rate', onConfirm: async () => { await api.post(`/countries/${c.code}/exchange-rate`, { rate }); ok('Rate approved'); refresh(); } })}>Approve rate</Button>}
            {editable && c.exchangeRateMicros && <Button variant="subtle" color="red" onClick={() => confirm({ title: 'Remove the rate?', message: 'Prices fall back to product prices in this currency only.', danger: true, onConfirm: async () => { await api.post(`/countries/${c.code}/exchange-rate`, { rate: null }); refresh(); } })}>Remove</Button>}
          </Group>
        </Card>
      )}

      <Card withBorder>
        <Group justify="space-between" mb="sm">
          <Text fw={700}>Delivery zones</Text>
          {editable && <Button size="xs" variant="light" leftSection={<IconPlus size={14} />} onClick={() => setZone('new')}>Add zone</Button>}
        </Group>
        {c.zones.length === 0 && <Text size="sm" c="dimmed">No zones. Customers type their city freely and no delivery date is offered.</Text>}
        {c.zones.map((z) => (
          <Group key={z.id} justify="space-between" py={6} style={{ borderTop: '1px solid var(--mantine-color-default-border)' }}>
            <div>
              <Text size="sm" fw={600}>{z.name} {!z.isActive && <Badge size="xs" color="gray">Off</Badge>}</Text>
              <Text size="xs" c="dimmed">{z.cities || 'Any city'} · {z.slots.length ? z.slots.join(', ') : 'no time slots'} · {z.weekdays.map((d) => DAYS[d]).join(' ')}</Text>
            </div>
            {editable && <Group gap={4}>
              <ActionIcon variant="subtle" aria-label="Edit zone" onClick={() => setZone(z)}><IconPencil size={16} /></ActionIcon>
              <ActionIcon variant="subtle" color="red" aria-label="Delete zone" onClick={() => confirm({ title: `Delete ${z.name}?`, message: 'Customers can no longer choose it.', danger: true, onConfirm: async () => { await api.del(`/zones/${z.id}`); refresh(); } })}><IconTrash size={16} /></ActionIcon>
            </Group>}
          </Group>
        ))}
      </Card>
      <ZoneModal country={c} zone={zone} onClose={() => setZone(null)} />
    </Stack>
  );
}

export default function Countries() {
  const { can } = useAuth();
  const { data } = useQuery({ queryKey: ['countries'], queryFn: () => api.get<Country[]>('/countries') });
  if (!data) return <Loading />;
  return (
    <>
      <PageHeader title="Countries & delivery" description="Where you deliver, in which currency, with what fees and tax. Only the UAE is switched on; other GCC countries are ready but off until you set their prices and rules." />
      <Accordion variant="separated" defaultValue="AE">
        {data.map((c) => (
          <Accordion.Item key={c.code} value={c.code}>
            <Accordion.Control>
              <Group>
                <Text fw={600}>{c.name}</Text>
                <Badge variant="light" color={c.isEnabled ? 'avocado' : 'gray'}>{c.isEnabled ? 'On' : 'Off'}</Badge>
                <Badge variant="outline" color="gray">{c.pricingMode === 'LOCAL' ? c.localCurrency : 'AED'}</Badge>
              </Group>
            </Accordion.Control>
            <Accordion.Panel><CountryCard c={c} editable={can('settings', 'edit')} /></Accordion.Panel>
          </Accordion.Item>
        ))}
      </Accordion>
    </>
  );
}
