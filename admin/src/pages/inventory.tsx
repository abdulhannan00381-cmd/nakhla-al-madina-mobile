import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Anchor, Badge, Button, Drawer, Group, Menu, NumberInput, SegmentedControl, Select, Stack, Switch, Table, Text, TextInput, Textarea } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconDownload, IconSearch } from '@tabler/icons-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { formatMoney } from '../money';
import { DataTable, fail, fmtDate, humanize, ok, PageHeader, type Column } from '../components/ui';

interface Row { variantId: number; productId: number; productName: string; variantName: string | null; sku: string | null; trackStock: boolean; stockQty: number; lowStockThreshold: number; outOfStockBehavior: string; status: string; image: string | null; priceMinor: number }
interface Movement { id: number; delta: number; balance: number; reason: string; note: string | null; orderId: number | null; adminName: string | null; createdAt: string }

function AdjustDrawer({ row, onClose }: { row: Row | null; onClose: () => void }) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const [mode, setMode] = useState<'delta' | 'set'>('delta');
  const [qty, setQty] = useState<number | string>('');
  const [reason, setReason] = useState<string>('RESTOCK');
  const [note, setNote] = useState('');
  const history = useQuery({ queryKey: ['inventory-history', row?.variantId], queryFn: () => api.get<Movement[]>(`/inventory/${row!.variantId}/history`), enabled: !!row });
  if (!row) return null;
  const save = async () => {
    try {
      await api.post('/inventory/adjust', { variantId: row.variantId, [mode === 'delta' ? 'delta' : 'setTo']: Number(qty), reason, note: note || undefined, enableTracking: !row.trackStock });
      ok('Stock updated');
      setQty('');
      setNote('');
      qc.invalidateQueries({ queryKey: ['inventory'] });
      history.refetch();
      onClose();
    } catch (e) {
      fail(e);
    }
  };
  return (
    <Drawer opened onClose={onClose} position="right" size="md" title={`${row.productName}${row.variantName ? ` · ${row.variantName}` : ''}`}>
      <Stack>
        <Text>Current stock: <b>{row.trackStock ? row.stockQty : 'not tracked'}</b></Text>
        {can('inventory', 'edit') && (
          <>
            <SegmentedControl value={mode} onChange={(v) => setMode(v as 'delta' | 'set')} data={[{ value: 'delta', label: 'Add / remove' }, { value: 'set', label: 'Set exact count' }]} />
            <NumberInput label={mode === 'delta' ? 'Change (use a minus sign to remove)' : 'New stock count'} value={qty} onChange={setQty} min={mode === 'set' ? 0 : undefined} />
            <Select label="Reason" allowDeselect={false} value={reason} onChange={(v) => setReason(v ?? 'RESTOCK')} data={['RESTOCK', 'DAMAGE', 'EXPIRED', 'CORRECTION', 'RETURN'].map((r) => ({ value: r, label: humanize(r) }))} />
            <Textarea label="Note" value={note} onChange={(e) => setNote(e.currentTarget.value)} />
            {!row.trackStock && <Text size="xs" c="dimmed">Saving turns on stock tracking for this item.</Text>}
            <Button disabled={qty === ''} onClick={save}>Save</Button>
          </>
        )}
        <Text fw={700} mt="md">History</Text>
        <Table fz="sm">
          <Table.Tbody>
            {(history.data ?? []).map((m) => (
              <Table.Tr key={m.id}>
                <Table.Td c={m.delta < 0 ? 'red' : 'avocado'}>{m.delta > 0 ? `+${m.delta}` : m.delta}</Table.Td>
                <Table.Td>{m.balance}</Table.Td>
                <Table.Td>{humanize(m.reason)}{m.note ? `: ${m.note}` : ''}</Table.Td>
                <Table.Td c="dimmed">{m.adminName ?? (m.orderId ? `order #${m.orderId}` : '')}<br />{fmtDate(m.createdAt)}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
        {history.data?.length === 0 && <Text size="sm" c="dimmed">No stock movements yet.</Text>}
      </Stack>
    </Drawer>
  );
}

export default function Inventory() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [dq] = useDebouncedValue(q, 250);
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<Row | null>(null);
  const { data, isLoading } = useQuery({ queryKey: ['inventory', dq, filter, page], queryFn: () => api.get<{ total: number; items: Row[] }>('/inventory', { q: dq, filter, page, pageSize: 50 }) });

  const toggleTracking = async (r: Row, on: boolean) => {
    try {
      await api.patch(`/inventory/${r.variantId}`, { trackStock: on });
      qc.invalidateQueries({ queryKey: ['inventory'] });
    } catch (e) {
      fail(e);
    }
  };

  const columns: Column<Row>[] = [
    { key: 'p', title: 'Product', render: (r) => <Group gap="sm" wrap="nowrap">{r.image ? <img className="nk-thumb" src={r.image} alt="" /> : <div className="nk-thumb" />}<div><Anchor size="sm" fw={600} onClick={(e) => { e.stopPropagation(); navigate(`/products/${r.productId}`); }}>{r.productName}</Anchor>{r.variantName && <Text size="xs" c="dimmed">{r.variantName}</Text>}</div></Group> },
    { key: 'sku', title: 'SKU', render: (r) => r.sku ?? '—' },
    { key: 'price', title: 'Price', render: (r) => formatMoney(r.priceMinor) },
    { key: 'track', title: 'Track stock', render: (r) => <Switch checked={r.trackStock} disabled={!can('inventory', 'edit')} onClick={(e) => e.stopPropagation()} onChange={(e) => toggleTracking(r, e.currentTarget.checked)} aria-label="Track stock" /> },
    { key: 'stock', title: 'In stock', align: 'right', render: (r) => (r.trackStock ? <Badge variant="light" color={r.stockQty <= 0 ? 'red' : r.stockQty <= r.lowStockThreshold ? 'orange' : 'avocado'}>{r.stockQty}</Badge> : <Text size="sm" c="dimmed">—</Text>) },
    { key: 'low', title: 'Alert at', align: 'right', render: (r) => (r.trackStock ? r.lowStockThreshold : '—') },
  ];

  return (
    <>
      <PageHeader
        title="Inventory"
        description="Stock levels for every product and variant. Orders reduce stock automatically and cancellations put it back."
        actions={can('inventory', 'export') && (
          <Menu>
            <Menu.Target><Button variant="default" leftSection={<IconDownload size={16} />}>Export</Button></Menu.Target>
            <Menu.Dropdown>
              <Menu.Item onClick={() => api.download('/inventory-export', { format: 'csv' }, 'inventory.csv').catch(fail)}>CSV</Menu.Item>
              <Menu.Item onClick={() => api.download('/inventory-export', { format: 'xlsx' }, 'inventory.xlsx').catch(fail)}>Excel</Menu.Item>
            </Menu.Dropdown>
          </Menu>
        )}
      />
      <Group mb="md">
        <TextInput leftSection={<IconSearch size={16} />} placeholder="Search product or SKU" value={q} onChange={(e) => { setQ(e.currentTarget.value); setPage(1); }} w={280} />
        <SegmentedControl value={filter} onChange={(v) => { setFilter(v); setPage(1); }} data={[{ value: 'all', label: 'All' }, { value: 'tracked', label: 'Tracked' }, { value: 'low', label: 'Low' }, { value: 'out', label: 'Out' }, { value: 'untracked', label: 'Not tracked' }]} />
      </Group>
      <DataTable columns={columns} rows={data?.items} loading={isLoading} total={data?.total} page={page} pageSize={50} onPage={setPage} rowKey={(r) => r.variantId} onRowClick={setOpen} />
      <AdjustDrawer key={open?.variantId} row={open} onClose={() => setOpen(null)} />
    </>
  );
}
