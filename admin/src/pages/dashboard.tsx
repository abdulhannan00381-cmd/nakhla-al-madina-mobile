import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Anchor, Badge, Card, Group, SegmentedControl, SimpleGrid, Stack, Table, Text, ThemeIcon } from '@mantine/core';
import { AreaChart } from '@mantine/charts';
import { useQuery } from '@tanstack/react-query';
import { IconAlertTriangle, IconCash, IconPackage, IconReceipt, IconUsers } from '@tabler/icons-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { formatMoney, sumList } from '../money';
import { EmptyState, fmtDate, Loading, PageHeader, StatusBadge } from '../components/ui';

type Money = { currency: string; amountMinor: number };
interface DashboardData {
  totals: { products: number; customers: number; orders: number; newCustomers: number; revenue: Money[]; averageOrder: Money[] };
  orderStatus: { pending: number; completed: number; cancelled: number; byStatus: Record<string, number> };
  lowStock: { variantId: number; productId: number; name: string; stockQty: number; threshold: number }[];
  bestSellers: { productId: number; name: string; qty: number; isAvocado: boolean }[];
  avocado: { quantity: number; revenue: Money[]; shareOfRevenue: Money[] };
  salesChart: { days: string[]; series: { currency: string; values: number[] }[]; orders: number[] };
  recentOrders: { id: number; number: string; contactName: string; status: string; totalMinor: number; currency: string; placedAt: string }[];
}
interface SettingsData { integrations: { email: boolean; push: boolean; tap: boolean } }

const RANGES: Record<string, number> = { '7': 7, '30': 30, '90': 90 };

function Kpi({ label, value, hint, icon: Icon }: { label: string; value: string | number; hint?: string; icon: typeof IconCash }) {
  return (
    <Card>
      <Group justify="space-between" align="flex-start">
        <div>
          <Text size="sm" c="dimmed">
            {label}
          </Text>
          <Text fw={700} fz={24} mt={4}>
            {value}
          </Text>
          {hint && (
            <Text size="xs" c="dimmed" mt={2}>
              {hint}
            </Text>
          )}
        </div>
        <ThemeIcon variant="light" size={40} radius="md">
          <Icon size={22} />
        </ThemeIcon>
      </Group>
    </Card>
  );
}

export default function Dashboard() {
  const [range, setRange] = useState('30');
  const { can } = useAuth();
  const navigate = useNavigate();
  const from = new Date(Date.now() - RANGES[range] * 86400_000).toISOString().slice(0, 10);
  const { data, isLoading } = useQuery({ queryKey: ['dashboard', range], queryFn: () => api.get<DashboardData>('/dashboard', { from }) });
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => api.get<SettingsData>('/settings'), enabled: can('settings') });
  if (isLoading || !data) return <Loading />;

  const main = data.salesChart.series.find((s) => s.currency === 'AED') ?? data.salesChart.series[0];
  const chart = data.salesChart.days.map((d, i) => ({ day: d.slice(5), Revenue: main ? main.values[i] / 100 : 0, Orders: data.salesChart.orders[i] }));
  const missing = settings.data ? (['email', 'push', 'tap'] as const).filter((k) => !settings.data!.integrations[k]) : [];
  const labels = { email: 'email (password resets, order alerts)', push: 'push notifications', tap: 'card payments' };

  return (
    <>
      <PageHeader
        title="Dashboard"
        description="How the store is doing"
        actions={<SegmentedControl value={range} onChange={setRange} data={[{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }]} />}
      />
      {missing.length > 0 && (
        <Alert color="yellow" icon={<IconAlertTriangle size={18} />} mb="lg" title="Not configured yet">
          {missing.map((m) => labels[m]).join(', ')}. The store works without them; see <Anchor onClick={() => navigate('/settings')}>Store settings → Integrations</Anchor>.
        </Alert>
      )}
      <SimpleGrid cols={{ base: 1, xs: 2, lg: 4 }} mb="lg">
        <Kpi label="Revenue" value={sumList(data.totals.revenue)} hint="Excludes cancelled orders" icon={IconCash} />
        <Kpi label="Orders" value={data.totals.orders} hint={`${data.orderStatus.pending} in progress now`} icon={IconReceipt} />
        <Kpi label="Average order" value={sumList(data.totals.averageOrder)} icon={IconCash} />
        <Kpi label="Customers" value={data.totals.customers} hint={`${data.totals.newCustomers} new in this period`} icon={IconUsers} />
      </SimpleGrid>

      <SimpleGrid cols={{ base: 1, lg: 3 }} mb="lg">
        <Card style={{ gridColumn: 'span 2' }}>
          <Text fw={700} mb="sm">
            Sales {main ? `(${main.currency})` : ''}
          </Text>
          {data.totals.orders === 0 ? (
            <EmptyState title="No orders in this period yet" hint="Orders placed in the app will appear here." />
          ) : (
            <AreaChart h={260} data={chart} dataKey="day" series={[{ name: 'Revenue', color: 'avocado.6' }]} curveType="monotone" withDots={false} valueFormatter={(v) => v.toFixed(2)} />
          )}
        </Card>
        <Card>
          <Group justify="space-between" mb="sm">
            <Text fw={700}>Avocado</Text>
            <Badge variant="light">signature</Badge>
          </Group>
          <Stack gap={6}>
            <Text size="sm">
              Units sold: <b>{data.avocado.quantity}</b>
            </Text>
            <Text size="sm">
              Revenue: <b>{sumList(data.avocado.revenue)}</b>
            </Text>
            <Text size="sm">
              Share of product sales: <b>{data.avocado.shareOfRevenue.map((s) => `${(s.amountMinor / 100).toFixed(1)}% ${s.currency}`).join(' · ') || '0%'}</b>
            </Text>
          </Stack>
          <Text fw={700} mt="lg" mb="xs">
            Best sellers
          </Text>
          {data.bestSellers.length === 0 ? (
            <Text size="sm" c="dimmed">
              No sales yet
            </Text>
          ) : (
            data.bestSellers.map((b) => (
              <Group key={b.productId} justify="space-between">
                <Anchor size="sm" onClick={() => navigate(`/products/${b.productId}`)}>
                  {b.name}
                </Anchor>
                <Text size="sm">{b.qty}</Text>
              </Group>
            ))
          )}
        </Card>
      </SimpleGrid>

      <SimpleGrid cols={{ base: 1, lg: 3 }}>
        <Card style={{ gridColumn: 'span 2' }}>
          <Group justify="space-between" mb="sm">
            <Text fw={700}>Recent orders</Text>
            {can('orders') && <Anchor onClick={() => navigate('/orders')}>All orders</Anchor>}
          </Group>
          {data.recentOrders.length === 0 ? (
            <EmptyState title="No orders yet" />
          ) : (
            <Table highlightOnHover>
              <Table.Tbody>
                {data.recentOrders.map((o) => (
                  <Table.Tr key={o.id} className="nk-clickable" onClick={() => navigate(`/orders/${o.id}`)}>
                    <Table.Td fw={600}>{o.number}</Table.Td>
                    <Table.Td>{o.contactName}</Table.Td>
                    <Table.Td>
                      <StatusBadge status={o.status} />
                    </Table.Td>
                    <Table.Td ta="right">{formatMoney(o.totalMinor, o.currency)}</Table.Td>
                    <Table.Td c="dimmed">{fmtDate(o.placedAt)}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </Card>
        <Card>
          <Group justify="space-between" mb="sm">
            <Text fw={700}>Low stock</Text>
            {can('inventory') && <Anchor onClick={() => navigate('/inventory')}>Inventory</Anchor>}
          </Group>
          {data.lowStock.length === 0 ? (
            <Group gap="xs">
              <IconPackage size={18} />
              <Text size="sm" c="dimmed">
                Nothing is running low (only products with stock tracking turned on are checked).
              </Text>
            </Group>
          ) : (
            data.lowStock.map((l) => (
              <Group key={l.variantId} justify="space-between">
                <Anchor size="sm" onClick={() => navigate(`/products/${l.productId}`)}>
                  {l.name}
                </Anchor>
                <Badge color={l.stockQty <= 0 ? 'red' : 'orange'} variant="light">
                  {l.stockQty} left
                </Badge>
              </Group>
            ))
          )}
        </Card>
      </SimpleGrid>
    </>
  );
}
