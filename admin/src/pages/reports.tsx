import { useState } from 'react';
import { Alert, Button, Card, Group, Menu, SegmentedControl, SimpleGrid, Tabs, Text } from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { BarChart, LineChart } from '@mantine/charts';
import { useQuery } from '@tanstack/react-query';
import { IconDownload } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { api } from '../api';
import { useAuth } from '../auth';
import { formatMoney, minorUnitOf } from '../money';
import { DataTable, fail, humanize, Loading, PageHeader, StatusBadge } from '../components/ui';

type Range = { from: string; to: string; interval: string };
const indexed = <T,>(rows: T[]) => rows.map((r, i) => ({ ...r, id: i }));
const major = (v: number, c: string) => v / 10 ** minorUnitOf(c);

function useReport<T>(name: string, r: Range, extra: Record<string, string> = {}) {
  return useQuery({ queryKey: ['report', name, r, extra], queryFn: () => api.get<T>(`/reports/${name}`, { ...r, ...extra }) });
}

function Sales({ r }: { r: Range }) {
  const { data } = useReport<{ periods: string[]; currencies: string[]; rows: { period: string; currency: string; orders: number; gross: number; discounts: number; delivery: number; tax: number; refunds: number; net: number }[] }>('sales', r);
  if (!data) return <Loading />;
  return (
    <>
      {data.currencies.map((c) => (
        <Card key={c} mb="md">
          <Text fw={700} mb="sm">Net sales ({c})</Text>
          <BarChart h={260} data={data.periods.map((p) => ({ period: p, Net: major(data.rows.find((x) => x.period === p && x.currency === c)?.net ?? 0, c) }))} dataKey="period" series={[{ name: 'Net', color: 'avocado.6' }]} valueFormatter={(v) => v.toFixed(minorUnitOf(c))} />
        </Card>
      ))}
      {data.currencies.length === 0 && <Alert mb="md">No sales in this period.</Alert>}
      <DataTable rows={indexed(data.rows)} columns={[
        { key: 'p', title: 'Period', render: (x) => x.period },
        { key: 'o', title: 'Orders', align: 'right', render: (x) => x.orders },
        { key: 'g', title: 'Gross', align: 'right', render: (x) => formatMoney(x.gross, x.currency) },
        { key: 'd', title: 'Discounts', align: 'right', render: (x) => formatMoney(x.discounts, x.currency) },
        { key: 'dl', title: 'Delivery', align: 'right', render: (x) => formatMoney(x.delivery, x.currency) },
        { key: 't', title: 'Tax', align: 'right', render: (x) => formatMoney(x.tax, x.currency) },
        { key: 'r', title: 'Refunds', align: 'right', render: (x) => formatMoney(x.refunds, x.currency) },
        { key: 'n', title: 'Net', align: 'right', render: (x) => <b>{formatMoney(x.net, x.currency)}</b> },
      ]} />
    </>
  );
}

function Simple<T extends Record<string, any>>({ name, r, extra, cols }: { name: string; r: Range; extra?: Record<string, string>; cols: { key: string; title: string; money?: boolean; right?: boolean }[] }) {
  const { data } = useReport<{ rows: T[] }>(name, r, extra);
  if (!data) return <Loading />;
  return (
    <DataTable rows={indexed(data.rows)} empty={<Text c="dimmed" p="md">Nothing in this period.</Text>} columns={cols.map((c) => ({ key: c.key, title: c.title, align: c.money || c.right ? 'right' : 'left', render: (x: T) => (c.money ? formatMoney(x[c.key], x.currency ?? 'AED') : String(x[c.key] ?? '—')) }))} />
  );
}

function Avocado({ r }: { r: Range }) {
  const { data } = useReport<{ periods: string[]; quantity: number[]; revenue: { currency: string; values: number[] }[]; totals: { quantity: number; orders: number }; catalog: { id: number; name: string; status: string; variety: string | null; origin: string | null; stock: number; tracked: boolean; salesCount: number }[]; campaignRedemptions: number }>('avocado', r);
  if (!data) return <Loading />;
  return (
    <>
      <SimpleGrid cols={{ base: 1, sm: 3 }} mb="md">
        <Card><Text size="sm" c="dimmed">Avocado units sold</Text><Text fw={700} fz={22}>{data.totals.quantity}</Text></Card>
        <Card><Text size="sm" c="dimmed">Orders with avocado</Text><Text fw={700} fz={22}>{data.totals.orders}</Text></Card>
        <Card><Text size="sm" c="dimmed">Avocado campaign coupon uses</Text><Text fw={700} fz={22}>{data.campaignRedemptions}</Text></Card>
      </SimpleGrid>
      <Card mb="md">
        <Text fw={700} mb="sm">Units sold</Text>
        <LineChart h={240} data={data.periods.map((p, i) => ({ period: p, Units: data.quantity[i], ...Object.fromEntries(data.revenue.map((x) => [x.currency, major(x.values[i], x.currency)])) }))} dataKey="period" series={[{ name: 'Units', color: 'avocado.6' }, ...data.revenue.map((x, i) => ({ name: x.currency, color: ['mango.6', 'sage.6', 'blue.6'][i % 3] }))]} curveType="monotone" />
      </Card>
      <DataTable rows={data.catalog} columns={[
        { key: 'n', title: 'Avocado product', render: (p) => <Text size="sm" fw={600}>{p.name}</Text> },
        { key: 'v', title: 'Variety / origin', render: (p) => [p.variety, p.origin].filter(Boolean).join(' · ') || '—' },
        { key: 's', title: 'Status', render: (p) => <StatusBadge status={p.status} /> },
        { key: 'st', title: 'Stock', align: 'right', render: (p) => (p.tracked ? p.stock : 'Not tracked') },
        { key: 'sc', title: 'Sold (all time)', align: 'right', render: (p) => p.salesCount },
      ]} />
    </>
  );
}

function Customers({ r }: { r: Range }) {
  const { data } = useReport<{ rows: { period: string; newCustomers: number; total: number }[]; activeBuyers: number; repeatBuyers: number }>('customers', r);
  if (!data) return <Loading />;
  return (
    <>
      <SimpleGrid cols={{ base: 1, sm: 3 }} mb="md">
        <Card><Text size="sm" c="dimmed">New customers</Text><Text fw={700} fz={22}>{data.rows.reduce((s, x) => s + x.newCustomers, 0)}</Text></Card>
        <Card><Text size="sm" c="dimmed">Customers who ordered</Text><Text fw={700} fz={22}>{data.activeBuyers}</Text></Card>
        <Card><Text size="sm" c="dimmed">Ordered more than once</Text><Text fw={700} fz={22}>{data.repeatBuyers}</Text></Card>
      </SimpleGrid>
      <Card><BarChart h={260} data={data.rows} dataKey="period" series={[{ name: 'newCustomers', label: 'New customers', color: 'avocado.6' }]} /></Card>
    </>
  );
}

function Inventory({ r }: { r: Range }) {
  const { data } = useReport<{ currency: string; note: string; totalValueMinor: number; untrackedVariants: number; rows: { product: string; variant: string; sku: string | null; stock: number; priceMinor: number; valueMinor: number }[] }>('inventory', r);
  if (!data) return <Loading />;
  return (
    <>
      <Alert mb="md">{data.note} Total: <b>{formatMoney(data.totalValueMinor, 'AED')}</b>. {data.untrackedVariants} products/variants do not track stock and are not included.</Alert>
      <DataTable rows={indexed(data.rows)} columns={[
        { key: 'p', title: 'Product', render: (x) => `${x.product}${x.variant && x.variant !== 'Default' ? ` · ${x.variant}` : ''}` },
        { key: 's', title: 'SKU', render: (x) => x.sku ?? '—' },
        { key: 'q', title: 'Stock', align: 'right', render: (x) => x.stock },
        { key: 'pr', title: 'Price', align: 'right', render: (x) => formatMoney(x.priceMinor, 'AED') },
        { key: 'v', title: 'Value', align: 'right', render: (x) => formatMoney(x.valueMinor, 'AED') },
      ]} />
    </>
  );
}

export default function Reports() {
  const { can } = useAuth();
  const [tab, setTab] = useState<string>('sales');
  const [dates, setDates] = useState<[string | null, string | null]>([dayjs().subtract(29, 'day').format('YYYY-MM-DD'), dayjs().format('YYYY-MM-DD')]);
  const [interval, setInterval] = useState('day');
  const r: Range = { from: dates[0] ?? dayjs().subtract(29, 'day').format('YYYY-MM-DD'), to: dates[1] ?? dates[0] ?? dayjs().format('YYYY-MM-DD'), interval };
  const exportAs = (format: 'csv' | 'xlsx') =>
    api.download(`/reports/${tab === 'avocado-products' ? 'products' : tab}`, { ...r, format, ...(tab === 'avocado-products' ? { avocado: 'true' } : {}) }, `${tab}-${r.from}-${r.to}.${format}`).catch(fail);
  return (
    <>
      <PageHeader
        title="Reports"
        description="Amounts are shown in the currency each order was paid in; different currencies are never added together. Cancelled orders are excluded and refunds are subtracted."
        actions={can('reports', 'export') && (
          <Menu>
            <Menu.Target><Button variant="default" leftSection={<IconDownload size={16} />}>Export</Button></Menu.Target>
            <Menu.Dropdown>
              <Menu.Item onClick={() => exportAs('csv')}>CSV</Menu.Item>
              <Menu.Item onClick={() => exportAs('xlsx')}>Excel</Menu.Item>
            </Menu.Dropdown>
          </Menu>
        )}
      />
      <Group mb="md">
        <DatePickerInput type="range" label="Dates" value={dates} onChange={(v) => setDates(v as [string | null, string | null])} maxDate={new Date()} w={280} presets={[
          { value: [dayjs().subtract(6, 'day').format('YYYY-MM-DD'), dayjs().format('YYYY-MM-DD')], label: 'Last 7 days' },
          { value: [dayjs().subtract(29, 'day').format('YYYY-MM-DD'), dayjs().format('YYYY-MM-DD')], label: 'Last 30 days' },
          { value: [dayjs().startOf('month').format('YYYY-MM-DD'), dayjs().format('YYYY-MM-DD')], label: 'This month' },
          { value: [dayjs().subtract(1, 'month').startOf('month').format('YYYY-MM-DD'), dayjs().subtract(1, 'month').endOf('month').format('YYYY-MM-DD')], label: 'Last month' },
          { value: [dayjs().startOf('year').format('YYYY-MM-DD'), dayjs().format('YYYY-MM-DD')], label: 'This year' },
        ]} />
        <div>
          <Text size="sm" fw={500} mb={4}>Group by</Text>
          <SegmentedControl value={interval} onChange={setInterval} data={[{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }]} />
        </div>
      </Group>
      <Tabs value={tab} onChange={(v) => setTab(v ?? 'sales')} keepMounted={false}>
        <Tabs.List mb="md">
          {['sales', 'products', 'categories', 'countries', 'avocado', 'avocado-products', 'customers', 'coupons', 'inventory'].map((t) => <Tabs.Tab key={t} value={t}>{t === 'avocado-products' ? 'Avocado products' : humanize(t)}</Tabs.Tab>)}
        </Tabs.List>
        <Tabs.Panel value="sales"><Sales r={r} /></Tabs.Panel>
        <Tabs.Panel value="products"><Simple name="products" r={r} cols={[{ key: 'name', title: 'Product' }, { key: 'quantity', title: 'Units', right: true }, { key: 'orders', title: 'Orders', right: true }, { key: 'revenueMinor', title: 'Revenue', money: true }]} /></Tabs.Panel>
        <Tabs.Panel value="avocado-products"><Simple name="products" r={r} extra={{ avocado: 'true' }} cols={[{ key: 'name', title: 'Product' }, { key: 'quantity', title: 'Units', right: true }, { key: 'orders', title: 'Orders', right: true }, { key: 'revenueMinor', title: 'Revenue', money: true }]} /></Tabs.Panel>
        <Tabs.Panel value="categories"><Simple name="categories" r={r} cols={[{ key: 'category', title: 'Category' }, { key: 'quantity', title: 'Units', right: true }, { key: 'revenueMinor', title: 'Revenue', money: true }]} /></Tabs.Panel>
        <Tabs.Panel value="countries"><Simple name="countries" r={r} cols={[{ key: 'country', title: 'Country' }, { key: 'orders', title: 'Orders', right: true }, { key: 'revenueMinor', title: 'Revenue', money: true }]} /></Tabs.Panel>
        <Tabs.Panel value="avocado"><Avocado r={r} /></Tabs.Panel>
        <Tabs.Panel value="customers"><Customers r={r} /></Tabs.Panel>
        <Tabs.Panel value="coupons"><Simple name="coupons" r={r} cols={[{ key: 'code', title: 'Coupon' }, { key: 'uses', title: 'Uses', right: true }, { key: 'discountMinor', title: 'Discount given', money: true }, { key: 'salesMinor', title: 'Order sales', money: true }]} /></Tabs.Panel>
        <Tabs.Panel value="inventory"><Inventory r={r} /></Tabs.Panel>
      </Tabs>
    </>
  );
}
