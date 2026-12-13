import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Anchor, Badge, Button, Card, Grid, Group, Select, SimpleGrid, Stack, Switch, Table, Text, Textarea, TextInput } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { IconArrowLeft } from '@tabler/icons-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { formatMoney, sumList } from '../money';
import { AsyncButton, confirm, fmtDate, Loading, ok, PageHeader, StatusBadge } from '../components/ui';
import { TempPasswordAlert } from './customers';

interface Detail {
  id: number; name: string; email: string; phone: string | null; isActive: boolean; groupId: number | null; countryCode: string | null; notes: string | null; marketingOptIn: boolean; createdAt: string; lastLoginAt: string | null; locale: string;
  addresses: { id: number; label: string | null; fullName: string; phone: string; countryCode: string; city: string; area: string | null; line1: string; line2: string | null; isDefault: boolean }[];
  orders: { id: number; number: string; status: string; paymentStatus: string; totalMinor: number; currency: string; placedAt: string }[];
  orderCount: number; ltv: { currency: string; amountMinor: number }[]; favoritesCount: number;
}

export default function CustomerDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { can } = useAuth();
  const { data: c, isLoading, refetch } = useQuery({ queryKey: ['customer', id], queryFn: () => api.get<Detail>(`/customers/${id}`) });
  const groups = useQuery({ queryKey: ['customer-groups'], queryFn: () => api.get<{ id: number; name: string }[]>('/customer-groups') });
  const [edit, setEdit] = useState<{ name: string; phone: string; groupId: string | null; notes: string; isActive: boolean } | null>(null);
  const [tempPw, setTempPw] = useState<string | null>(null);
  useEffect(() => {
    if (c) setEdit({ name: c.name, phone: c.phone ?? '', groupId: c.groupId ? String(c.groupId) : null, notes: c.notes ?? '', isActive: c.isActive });
  }, [c]);
  if (isLoading || !c || !edit) return <Loading />;
  const canEdit = can('customers', 'edit');
  return (
    <>
      <Anchor size="sm" mb="xs" onClick={() => navigate('/customers')}><Group gap={4}><IconArrowLeft size={14} /> Customers</Group></Anchor>
      <PageHeader title={c.name} description={`${c.email} · joined ${fmtDate(c.createdAt, false)} · last sign-in ${fmtDate(c.lastLoginAt)}`}
        actions={canEdit && <Button variant="default" onClick={() => confirm({ title: 'Reset password?', message: 'A temporary password is created and the customer is signed out everywhere.', onConfirm: async () => { setTempPw((await api.post<{ temporaryPassword: string }>(`/customers/${c.id}/reset-password`)).temporaryPassword); } })}>Reset password</Button>} />
      <SimpleGrid cols={{ base: 1, sm: 3 }} mb="lg">
        <Card><Text size="sm" c="dimmed">Orders</Text><Text fw={700} fz={22}>{c.orderCount}</Text></Card>
        <Card><Text size="sm" c="dimmed">Total spent</Text><Text fw={700} fz={22}>{sumList(c.ltv)}</Text></Card>
        <Card><Text size="sm" c="dimmed">Favourites</Text><Text fw={700} fz={22}>{c.favoritesCount}</Text></Card>
      </SimpleGrid>
      <Grid gap="lg">
        <Grid.Col span={{ base: 12, lg: 7 }}>
          <Card>
            <Text fw={700} mb="sm">Orders</Text>
            {c.orders.length === 0 ? <Text size="sm" c="dimmed">No orders yet</Text> : (
              <Table highlightOnHover>
                <Table.Tbody>
                  {c.orders.map((o) => (
                    <Table.Tr key={o.id} className="nk-clickable" onClick={() => navigate(`/orders/${o.id}`)}>
                      <Table.Td fw={600}>{o.number}</Table.Td><Table.Td><StatusBadge status={o.status} /></Table.Td><Table.Td>{fmtDate(o.placedAt)}</Table.Td><Table.Td ta="right">{formatMoney(o.totalMinor, o.currency)}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}
          </Card>
          <Card mt="lg">
            <Text fw={700} mb="sm">Saved addresses</Text>
            {c.addresses.length === 0 && <Text size="sm" c="dimmed">None</Text>}
            {c.addresses.map((a) => (
              <Text key={a.id} size="sm" mb="xs">{a.label && <b>{a.label}: </b>}{a.fullName}, {a.line1}{a.line2 ? `, ${a.line2}` : ''}, {[a.area, a.city, a.countryCode].filter(Boolean).join(', ')} · {a.phone} {a.isDefault && <Badge size="xs">Default</Badge>}</Text>
            ))}
          </Card>
        </Grid.Col>
        <Grid.Col span={{ base: 12, lg: 5 }}>
          <Card>
            <Stack>
              <Text fw={700}>Account</Text>
              <TextInput label="Name" value={edit.name} disabled={!canEdit} onChange={(e) => setEdit({ ...edit, name: e.currentTarget.value })} />
              <TextInput label="Phone" value={edit.phone} disabled={!canEdit} onChange={(e) => setEdit({ ...edit, phone: e.currentTarget.value })} />
              <Select label="Customer group" description="Wholesale prices apply to the Wholesale group" disabled={!canEdit} data={(groups.data ?? []).map((g) => ({ value: String(g.id), label: g.name }))} value={edit.groupId} onChange={(v) => setEdit({ ...edit, groupId: v })} />
              <Textarea label="Internal notes" autosize minRows={2} disabled={!canEdit} value={edit.notes} onChange={(e) => setEdit({ ...edit, notes: e.currentTarget.value })} />
              <Switch label="Account active (disabling signs the customer out)" disabled={!canEdit} checked={edit.isActive} onChange={(e) => setEdit({ ...edit, isActive: e.currentTarget.checked })} />
              <Text size="xs" c="dimmed">Marketing notifications: {c.marketingOptIn ? 'opted in' : 'not opted in'}</Text>
              {canEdit && <AsyncButton onClick={async () => { await api.patch(`/customers/${c.id}`, { name: edit.name, phone: edit.phone || null, groupId: edit.groupId ? Number(edit.groupId) : null, notes: edit.notes || null, isActive: edit.isActive }); ok('Saved'); refetch(); }}>Save</AsyncButton>}
            </Stack>
          </Card>
        </Grid.Col>
      </Grid>
      <TempPasswordAlert password={tempPw} onClose={() => setTempPw(null)} />
    </>
  );
}
