import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Badge, Button, Group, Menu, Modal, Select, Stack, Tabs, Text, TextInput, Textarea } from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { useDebouncedValue } from '@mantine/hooks';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconDownload, IconSearch } from '@tabler/icons-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { formatMoney } from '../money';
import { DataTable, fail, fmtDate, humanize, ok, PageHeader, StatusBadge, type Column } from '../components/ui';

export const ORDER_STATUSES = ['RECEIVED', 'CONFIRMED', 'PROCESSING', 'PACKED', 'SHIPPED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'];
interface Row { id: number; number: string; status: string; paymentStatus: string; paymentMethod: string; contactName: string; countryCode: string; city: string; currency: string; totalMinor: number; itemCount: number; placedAt: string; deliveryDate: string | null; deliverySlot: string | null }
const day = (d: string | null) => (d ? d.slice(0, 10) : undefined);

export default function Orders() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const qc = useQueryClient();
  const [tab, setTab] = useState('open');
  const [q, setQ] = useState('');
  const [dq] = useDebouncedValue(q, 250);
  const [payment, setPayment] = useState<string | null>(null);
  const [method, setMethod] = useState<string | null>(null);
  const [range, setRange] = useState<[string | null, string | null]>([null, null]);
  const [deliveryDate, setDeliveryDate] = useState<string | null>(null);
  const [avocado, setAvocado] = useState(false);
  const [sort, setSort] = useState('-placedAt');
  const [page, setPage] = useState(1);
  const [sel, setSel] = useState<(string | number)[]>([]);
  const [bulkStatus, setBulkStatus] = useState<string | null>(null);
  const [bulkReason, setBulkReason] = useState('');

  const status = tab === 'open' ? 'RECEIVED,CONFIRMED,PROCESSING,PACKED,SHIPPED,OUT_FOR_DELIVERY' : tab === 'all' ? undefined : tab;
  const params = { q: dq, status, paymentStatus: payment ?? undefined, paymentMethod: method ?? undefined, from: day(range[0]), to: day(range[1]), deliveryDate: day(deliveryDate), avocado: avocado ? 'true' : undefined, sort, page, pageSize: 25 };
  const { data, isLoading } = useQuery({ queryKey: ['orders', params], queryFn: () => api.get<{ total: number; statusCounts: Record<string, number>; items: Row[] }>('/orders', params), refetchInterval: 30_000 });
  const counts = data?.statusCounts ?? {};
  const open = ['RECEIVED', 'CONFIRMED', 'PROCESSING', 'PACKED', 'SHIPPED', 'OUT_FOR_DELIVERY'].reduce((s, k) => s + (counts[k] ?? 0), 0);

  const applyBulk = async () => {
    try {
      const r = await api.post<{ updated: number; results: { id: number; ok: boolean; error?: string }[] }>('/orders/bulk-status', { ids: sel, status: bulkStatus, cancelReason: bulkStatus === 'CANCELLED' ? bulkReason : undefined });
      const failed = r.results.filter((x) => !x.ok);
      if (failed.length) fail(new Error(`${r.updated} updated, ${failed.length} skipped: ${failed[0].error}`));
      else ok(`${r.updated} orders updated`);
      setSel([]);
      setBulkStatus(null);
      qc.invalidateQueries({ queryKey: ['orders'] });
    } catch (e) {
      fail(e);
    }
  };

  const columns: Column<Row>[] = [
    { key: 'n', title: 'Order', render: (o) => <Text fw={700} size="sm">{o.number}</Text> },
    { key: 'date', title: 'Placed', render: (o) => <Text size="sm">{fmtDate(o.placedAt)}</Text> },
    { key: 'c', title: 'Customer', render: (o) => <><Text size="sm">{o.contactName}</Text><Text size="xs" c="dimmed">{o.city}, {o.countryCode}</Text></> },
    { key: 's', title: 'Status', render: (o) => <StatusBadge status={o.status} /> },
    { key: 'p', title: 'Payment', render: (o) => <Group gap={4}><StatusBadge status={o.paymentStatus} /><Badge variant="outline" size="xs">{o.paymentMethod === 'cod' ? 'Cash' : 'Card'}</Badge></Group> },
    { key: 'd', title: 'Delivery', render: (o) => <Text size="sm">{o.deliveryDate ? `${fmtDate(o.deliveryDate, false)}${o.deliverySlot ? ` · ${o.deliverySlot}` : ''}` : '—'}</Text> },
    { key: 't', title: 'Total', align: 'right', render: (o) => <Text size="sm" fw={600}>{formatMoney(o.totalMinor, o.currency)}</Text> },
  ];

  return (
    <>
      <PageHeader
        title="Orders"
        description="New orders appear here automatically (refreshes every 30 seconds)."
        actions={can('orders', 'export') && (
          <Menu>
            <Menu.Target><Button variant="default" leftSection={<IconDownload size={16} />}>Export</Button></Menu.Target>
            <Menu.Dropdown>
              <Menu.Item onClick={() => api.download('/orders-export', { ...params, page: undefined, format: 'csv' }, 'orders.csv').catch(fail)}>Orders (CSV)</Menu.Item>
              <Menu.Item onClick={() => api.download('/orders-export', { ...params, page: undefined, format: 'xlsx' }, 'orders.xlsx').catch(fail)}>Orders (Excel)</Menu.Item>
              <Menu.Item onClick={() => api.download('/orders-export', { ...params, page: undefined, format: 'xlsx', lines: 'true' }, 'order-lines.xlsx').catch(fail)}>Order lines (Excel)</Menu.Item>
            </Menu.Dropdown>
          </Menu>
        )}
      />
      <Tabs value={tab} onChange={(v) => { setTab(v ?? 'open'); setPage(1); setSel([]); }} mb="md">
        <Tabs.List>
          <Tabs.Tab value="open" rightSection={open ? <Badge size="xs" circle>{open}</Badge> : null}>In progress</Tabs.Tab>
          <Tabs.Tab value="RECEIVED" rightSection={counts.RECEIVED ? <Badge size="xs" color="blue">{counts.RECEIVED}</Badge> : null}>New</Tabs.Tab>
          <Tabs.Tab value="OUT_FOR_DELIVERY">Out for delivery</Tabs.Tab>
          <Tabs.Tab value="DELIVERED">Delivered</Tabs.Tab>
          <Tabs.Tab value="CANCELLED">Cancelled</Tabs.Tab>
          <Tabs.Tab value="all">All</Tabs.Tab>
        </Tabs.List>
      </Tabs>
      <Group mb="md" gap="sm">
        <TextInput leftSection={<IconSearch size={16} />} placeholder="Order number, name, phone, email" value={q} onChange={(e) => { setQ(e.currentTarget.value); setPage(1); }} w={280} />
        <Select placeholder="Payment status" clearable w={170} value={payment} onChange={setPayment} data={['PENDING', 'PAID', 'FAILED', 'REFUNDED', 'PARTIALLY_REFUNDED', 'CANCELLED'].map((s) => ({ value: s, label: humanize(s) }))} />
        <Select placeholder="Payment method" clearable w={160} value={method} onChange={setMethod} data={[{ value: 'cod', label: 'Cash on delivery' }, { value: 'card', label: 'Card' }]} />
        <DatePickerInput type="range" placeholder="Placed between" clearable w={240} value={range} onChange={(v) => setRange(v as [string | null, string | null])} />
        <DatePickerInput placeholder="Delivery date" clearable w={160} value={deliveryDate} onChange={(v) => setDeliveryDate(v as string | null)} />
        <Button variant={avocado ? 'filled' : 'default'} onClick={() => setAvocado(!avocado)}>Avocado orders</Button>
        <Select w={170} value={sort} onChange={(v) => setSort(v ?? '-placedAt')} data={[{ value: '-placedAt', label: 'Newest first' }, { value: 'placedAt', label: 'Oldest first' }, { value: '-total', label: 'Highest total' }, { value: 'total', label: 'Lowest total' }]} />
      </Group>
      {sel.length > 0 && can('orders', 'edit') && (
        <Group mb="sm">
          <Text size="sm" fw={600}>{sel.length} selected</Text>
          <Menu>
            <Menu.Target><Button size="xs" variant="light">Change status</Button></Menu.Target>
            <Menu.Dropdown>{ORDER_STATUSES.map((s) => <Menu.Item key={s} onClick={() => setBulkStatus(s)}>{humanize(s)}</Menu.Item>)}</Menu.Dropdown>
          </Menu>
          <Button size="xs" variant="light" onClick={async () => { for (const id of sel) await api.openPdf(`/orders/${id}/packing-slip.pdf`).catch(fail); }}>Print packing slips</Button>
        </Group>
      )}
      <DataTable columns={columns} rows={data?.items} loading={isLoading} total={data?.total} page={page} pageSize={25} onPage={setPage} selected={sel} onSelect={can('orders', 'edit') ? setSel : undefined} onRowClick={(o) => navigate(`/orders/${o.id}`)} />
      <Modal opened={!!bulkStatus} onClose={() => setBulkStatus(null)} title={`Mark ${sel.length} orders as ${humanize(bulkStatus ?? '')}`}>
        <Stack>
          <Text size="sm" c="dimmed">Customers are notified. Orders that cannot move to this status (e.g. already delivered) are skipped.</Text>
          {bulkStatus === 'CANCELLED' && <Textarea label="Reason (shown to the customer)" required value={bulkReason} onChange={(e) => setBulkReason(e.currentTarget.value)} />}
          <Button disabled={bulkStatus === 'CANCELLED' && !bulkReason.trim()} onClick={applyBulk}>Update orders</Button>
        </Stack>
      </Modal>
    </>
  );
}
