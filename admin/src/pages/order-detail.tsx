import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ActionIcon, Alert, Anchor, Badge, Button, Card, CopyButton, Divider, Grid, Group, Menu, Modal, Stack, Switch, Table, Text, Textarea, TextInput, Timeline } from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { useQuery } from '@tanstack/react-query';
import { IconArrowLeft, IconCash, IconChevronDown, IconFileInvoice, IconLink, IconMinus, IconPackage, IconPlus, IconTruckDelivery } from '@tabler/icons-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { formatMoney, minorUnitOf } from '../money';
import { AsyncButton, fail, fmtDate, humanize, Loading, MoneyInput, ok, PageHeader, StatusBadge } from '../components/ui';
import { ORDER_STATUSES } from './orders';

interface Item { id: number; variantId: number | null; productId: number; productName: string; variantName: string | null; sku: string | null; image: string | null; unitPriceMinor: number; quantity: number; lineTotalMinor: number; isAvocado: boolean }
interface OrderDetail {
  id: number; number: string; status: string; paymentStatus: string; paymentMethod: string; currency: string; subtotalMinor: number; discountMinor: number; deliveryFeeMinor: number; taxMinor: number; totalMinor: number; refundedMinor: number;
  taxLabel: string | null; taxRateBps: number; taxInclusive: boolean; couponCode: string | null; contactName: string; contactPhone: string; contactEmail: string; countryCode: string; city: string; area: string | null; line1: string; line2: string | null;
  instructions: string | null; deliveryDate: string | null; deliverySlot: string | null; trackingCarrier: string | null; trackingNumber: string | null; trackingUrl: string | null; cancelReason: string | null; placedAt: string;
  items: Item[]; history: { id: number; status: string; note: string | null; adminName: string | null; createdAt: string }[]; notes: { id: number; body: string; adminName: string | null; createdAt: string }[];
  payments: { id: number; provider: string; status: string; amountMinor: number; currency: string; providerRef: string | null; rawStatus: string | null; createdAt: string }[];
  refunds: { id: number; amountMinor: number; reason: string | null; method: string; status: string; restock: boolean; adminName: string | null; createdAt: string }[];
  customer: { id: number; name: string; email: string; phone: string | null; groupId: number | null };
  zone: { id: number; name: string } | null; editable: boolean; refundableMinor: number; gatewayRefund: boolean;
}

const NEXT: Record<string, string> = { RECEIVED: 'CONFIRMED', CONFIRMED: 'PROCESSING', PROCESSING: 'PACKED', PACKED: 'SHIPPED', SHIPPED: 'OUT_FOR_DELIVERY', OUT_FOR_DELIVERY: 'DELIVERED' };

export default function OrderDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { can } = useAuth();
  const canEdit = can('orders', 'edit');
  const { data: o, isLoading, refetch } = useQuery({ queryKey: ['order', id], queryFn: () => api.get<OrderDetail>(`/orders/${id}`) });
  const [statusModal, setStatusModal] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState('');
  const [note, setNote] = useState('');
  const [refundOpen, setRefundOpen] = useState(false);
  const [refund, setRefund] = useState<{ amount: number | null; reason: string; restock: boolean }>({ amount: null, reason: '', restock: false });
  const [editItems, setEditItems] = useState<Record<number, number> | null>(null);
  const [tracking, setTracking] = useState<{ trackingCarrier: string; trackingNumber: string; trackingUrl: string; deliveryDate: string | null; deliverySlot: string } | null>(null);
  const [payLink, setPayLink] = useState<string | null>(null);
  if (isLoading || !o) return <Loading />;

  const setStatus = async () => {
    try {
      await api.post(`/orders/${o.id}/status`, { status: statusModal, note: statusNote || undefined, cancelReason: statusModal === 'CANCELLED' ? statusNote : undefined });
      ok(`Order marked ${humanize(statusModal!)}. The customer was notified.`);
      setStatusModal(null);
      setStatusNote('');
      refetch();
    } catch (e) {
      fail(e);
    }
  };
  const flowIndex = ORDER_STATUSES.indexOf(o.status);
  const next = NEXT[o.status];
  const finished = o.status === 'DELIVERED' || o.status === 'CANCELLED';

  return (
    <>
      <Anchor size="sm" mb="xs" onClick={() => navigate('/orders')}><Group gap={4}><IconArrowLeft size={14} /> Orders</Group></Anchor>
      <PageHeader
        title={`Order ${o.number}`}
        description={<Group gap="xs"><StatusBadge status={o.status} /><StatusBadge status={o.paymentStatus} /><Text size="sm" c="dimmed">placed {fmtDate(o.placedAt)} · {o.paymentMethod === 'cod' ? 'Cash on delivery' : 'Card'}</Text></Group>}
        actions={
          <>
            <Menu>
              <Menu.Target><Button variant="default" leftSection={<IconFileInvoice size={16} />} rightSection={<IconChevronDown size={14} />}>Print</Button></Menu.Target>
              <Menu.Dropdown>
                <Menu.Item onClick={() => api.openPdf(`/orders/${o.id}/invoice.pdf`).catch(fail)}>Invoice (PDF)</Menu.Item>
                <Menu.Item onClick={() => api.openPdf(`/orders/${o.id}/packing-slip.pdf`).catch(fail)}>Packing slip (PDF)</Menu.Item>
              </Menu.Dropdown>
            </Menu>
            {canEdit && !finished && (
              <Menu>
                <Menu.Target><Button variant="default" rightSection={<IconChevronDown size={14} />}>Set status</Button></Menu.Target>
                <Menu.Dropdown>
                  {ORDER_STATUSES.filter((s, i) => s === 'CANCELLED' || i > flowIndex).map((s) => <Menu.Item key={s} color={s === 'CANCELLED' ? 'red' : undefined} onClick={() => setStatusModal(s)}>{humanize(s)}</Menu.Item>)}
                </Menu.Dropdown>
              </Menu>
            )}
            {canEdit && next && <Button onClick={() => setStatusModal(next)} leftSection={next === 'OUT_FOR_DELIVERY' || next === 'SHIPPED' ? <IconTruckDelivery size={16} /> : <IconPackage size={16} />}>Mark {humanize(next).toLowerCase()}</Button>}
          </>
        }
      />
      {o.cancelReason && <Alert color="red" mb="md">Cancelled: {o.cancelReason}</Alert>}
      <Grid gap="lg">
        <Grid.Col span={{ base: 12, lg: 8 }}>
          <Stack>
            <Card>
              <Group justify="space-between" mb="sm">
                <Text fw={700}>Items</Text>
                {canEdit && o.editable && !editItems && <Button size="xs" variant="light" onClick={() => setEditItems(Object.fromEntries(o.items.map((i) => [i.id, i.quantity])))}>Edit items</Button>}
              </Group>
              <Table verticalSpacing="sm">
                <Table.Tbody>
                  {o.items.map((i) => (
                    <Table.Tr key={i.id}>
                      <Table.Td>
                        <Group gap="sm" wrap="nowrap">
                          {i.image ? <img className="nk-thumb" src={i.image} alt="" /> : <div className="nk-thumb" />}
                          <div>
                            <Anchor size="sm" fw={600} onClick={() => navigate(`/products/${i.productId}`)}>{i.productName}</Anchor>
                            <Text size="xs" c="dimmed">{[i.variantName, i.sku].filter(Boolean).join(' · ')} {i.isAvocado && <Badge size="xs" variant="light">Avocado</Badge>}</Text>
                          </div>
                        </Group>
                      </Table.Td>
                      <Table.Td>{formatMoney(i.unitPriceMinor, o.currency)}</Table.Td>
                      <Table.Td w={140}>
                        {editItems ? (
                          <Group gap={4} wrap="nowrap">
                            <ActionIcon variant="default" size="sm" aria-label="Less" onClick={() => setEditItems({ ...editItems, [i.id]: Math.max(0, editItems[i.id] - 1) })}><IconMinus size={12} /></ActionIcon>
                            <Text w={32} ta="center" c={editItems[i.id] === 0 ? 'red' : undefined}>{editItems[i.id]}</Text>
                            <ActionIcon variant="default" size="sm" aria-label="More" onClick={() => setEditItems({ ...editItems, [i.id]: editItems[i.id] + 1 })}><IconPlus size={12} /></ActionIcon>
                          </Group>
                        ) : (
                          <Text>× {i.quantity}</Text>
                        )}
                      </Table.Td>
                      <Table.Td ta="right" fw={600}>{formatMoney(i.lineTotalMinor, o.currency)}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
              {editItems && (
                <Group justify="flex-end" mt="sm">
                  <Text size="xs" c="dimmed" mr="auto">Set a quantity to 0 to remove the line. Stock and totals are recalculated.</Text>
                  <Button variant="default" size="xs" onClick={() => setEditItems(null)}>Cancel</Button>
                  <AsyncButton size="xs" onClick={async () => { await api.put(`/orders/${o.id}/items`, { items: Object.entries(editItems).map(([k, q]) => ({ id: Number(k), quantity: q })) }); ok('Order updated'); setEditItems(null); refetch(); }}>Save items</AsyncButton>
                </Group>
              )}
              <Divider my="sm" />
              <Stack gap={4} ml="auto" maw={320}>
                <Group justify="space-between"><Text size="sm">Subtotal</Text><Text size="sm">{formatMoney(o.subtotalMinor, o.currency)}</Text></Group>
                {o.discountMinor > 0 && <Group justify="space-between"><Text size="sm">Discount{o.couponCode ? ` (${o.couponCode})` : ''}</Text><Text size="sm" c="red">−{formatMoney(o.discountMinor, o.currency)}</Text></Group>}
                <Group justify="space-between"><Text size="sm">Delivery</Text><Text size="sm">{o.deliveryFeeMinor ? formatMoney(o.deliveryFeeMinor, o.currency) : 'Free'}</Text></Group>
                {(o.taxMinor > 0 || o.taxRateBps > 0) && <Group justify="space-between"><Text size="sm">{o.taxLabel ?? 'Tax'} {(o.taxRateBps / 100).toFixed(2)}%{o.taxInclusive ? ' (included)' : ''}</Text><Text size="sm">{formatMoney(o.taxMinor, o.currency)}</Text></Group>}
                <Group justify="space-between"><Text fw={700}>Total</Text><Text fw={700}>{formatMoney(o.totalMinor, o.currency)}</Text></Group>
                {o.refundedMinor > 0 && <Group justify="space-between"><Text size="sm" c="orange">Refunded</Text><Text size="sm" c="orange">−{formatMoney(o.refundedMinor, o.currency)}</Text></Group>}
              </Stack>
            </Card>

            <Card>
              <Group justify="space-between" mb="sm">
                <Text fw={700}>Payment</Text>
                <Group gap="xs">
                  {canEdit && o.paymentMethod === 'cod' && o.paymentStatus === 'PENDING' && !finished && <AsyncButton size="xs" variant="light" leftSection={<IconCash size={14} />} onClick={async () => { await api.patch(`/orders/${o.id}`, { paymentStatus: 'PAID' }); ok('Marked as paid'); refetch(); }}>Mark cash received</AsyncButton>}
                  {canEdit && o.paymentMethod === 'card' && ['PENDING', 'FAILED'].includes(o.paymentStatus) && !finished && <AsyncButton size="xs" variant="light" leftSection={<IconLink size={14} />} onClick={async () => { setPayLink((await api.post<{ redirectUrl: string }>(`/orders/${o.id}/payment-link`)).redirectUrl); }}>Payment link</AsyncButton>}
                  {canEdit && o.refundableMinor > 0 && <Button size="xs" variant="light" color="orange" onClick={() => { setRefund({ amount: o.refundableMinor, reason: '', restock: false }); setRefundOpen(true); }}>Refund</Button>}
                </Group>
              </Group>
              <Table fz="sm">
                <Table.Tbody>
                  {o.payments.map((p) => (
                    <Table.Tr key={p.id}><Table.Td>{p.provider === 'cod' ? 'Cash on delivery' : 'Card (Tap)'}</Table.Td><Table.Td><StatusBadge status={p.status} /></Table.Td><Table.Td>{formatMoney(p.amountMinor, p.currency)}</Table.Td><Table.Td c="dimmed">{p.providerRef ?? ''}</Table.Td></Table.Tr>
                  ))}
                  {o.refunds.map((r) => (
                    <Table.Tr key={`r${r.id}`}><Table.Td>Refund ({r.method})</Table.Td><Table.Td><Badge variant="light" color={r.status === 'failed' ? 'red' : 'orange'}>{r.status}</Badge></Table.Td><Table.Td>−{formatMoney(r.amountMinor, o.currency)}</Table.Td><Table.Td c="dimmed">{r.reason} · {r.adminName} · {fmtDate(r.createdAt)}</Table.Td></Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
              {payLink && (
                <Group mt="sm"><TextInput value={payLink} readOnly style={{ flex: 1 }} /><CopyButton value={payLink}>{({ copied, copy }) => <Button onClick={copy}>{copied ? 'Copied' : 'Copy'}</Button>}</CopyButton></Group>
              )}
            </Card>

            <Card>
              <Text fw={700} mb="sm">Internal notes</Text>
              {canEdit && (
                <Group align="flex-end" mb="md">
                  <Textarea placeholder="Visible to the team only" value={note} onChange={(e) => setNote(e.currentTarget.value)} style={{ flex: 1 }} autosize minRows={1} />
                  <AsyncButton disabled={!note.trim()} onClick={async () => { await api.post(`/orders/${o.id}/notes`, { body: note }); setNote(''); refetch(); }}>Add</AsyncButton>
                </Group>
              )}
              {o.notes.map((n) => (
                <div key={n.id} style={{ marginBottom: 10 }}>
                  <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{n.body}</Text>
                  <Text size="xs" c="dimmed">{n.adminName ?? 'System'} · {fmtDate(n.createdAt)}</Text>
                </div>
              ))}
              {o.notes.length === 0 && <Text size="sm" c="dimmed">No notes</Text>}
            </Card>
          </Stack>
        </Grid.Col>

        <Grid.Col span={{ base: 12, lg: 4 }}>
          <Stack>
            <Card>
              <Text fw={700} mb="xs">Customer</Text>
              <Anchor fw={600} onClick={() => can('customers') && navigate(`/customers/${o.customer.id}`)}>{o.contactName}</Anchor>
              <Text size="sm"><Anchor href={`tel:${o.contactPhone}`}>{o.contactPhone}</Anchor></Text>
              <Text size="sm"><Anchor href={`mailto:${o.contactEmail}`}>{o.contactEmail}</Anchor></Text>
              <Divider my="sm" />
              <Text fw={700} mb="xs">Delivery address</Text>
              <Text size="sm">{o.line1}{o.line2 ? `, ${o.line2}` : ''}</Text>
              <Text size="sm">{[o.area, o.city, o.countryCode].filter(Boolean).join(', ')}</Text>
              {o.zone && <Text size="sm" c="dimmed">Zone: {o.zone.name}</Text>}
              {o.instructions && <Alert mt="xs" p="xs" color="yellow">{o.instructions}</Alert>}
            </Card>
            <Card>
              <Group justify="space-between" mb="xs">
                <Text fw={700}>Delivery</Text>
                {canEdit && !tracking && <Anchor size="sm" onClick={() => setTracking({ trackingCarrier: o.trackingCarrier ?? '', trackingNumber: o.trackingNumber ?? '', trackingUrl: o.trackingUrl ?? '', deliveryDate: o.deliveryDate?.slice(0, 10) ?? null, deliverySlot: o.deliverySlot ?? '' })}>Edit</Anchor>}
              </Group>
              {tracking ? (
                <Stack gap="xs">
                  <DatePickerInput label="Delivery date" clearable value={tracking.deliveryDate} onChange={(v) => setTracking({ ...tracking, deliveryDate: v as string | null })} />
                  <TextInput label="Time slot" value={tracking.deliverySlot} onChange={(e) => setTracking({ ...tracking, deliverySlot: e.currentTarget.value })} />
                  <TextInput label="Courier / driver" value={tracking.trackingCarrier} onChange={(e) => setTracking({ ...tracking, trackingCarrier: e.currentTarget.value })} />
                  <TextInput label="Tracking number" value={tracking.trackingNumber} onChange={(e) => setTracking({ ...tracking, trackingNumber: e.currentTarget.value })} />
                  <TextInput label="Tracking link" placeholder="https://" value={tracking.trackingUrl} onChange={(e) => setTracking({ ...tracking, trackingUrl: e.currentTarget.value })} />
                  <Group justify="flex-end">
                    <Button size="xs" variant="default" onClick={() => setTracking(null)}>Cancel</Button>
                    <AsyncButton size="xs" onClick={async () => { await api.patch(`/orders/${o.id}`, { ...tracking, deliveryDate: tracking.deliveryDate?.slice(0, 10) ?? null, deliverySlot: tracking.deliverySlot || null, trackingCarrier: tracking.trackingCarrier || null, trackingNumber: tracking.trackingNumber || null }); ok('Saved'); setTracking(null); refetch(); }}>Save</AsyncButton>
                  </Group>
                </Stack>
              ) : (
                <Stack gap={2}>
                  <Text size="sm">{o.deliveryDate ? `${fmtDate(o.deliveryDate, false)}${o.deliverySlot ? `, ${o.deliverySlot}` : ''}` : 'No date chosen'}</Text>
                  {o.trackingCarrier && <Text size="sm">{o.trackingCarrier}</Text>}
                  {o.trackingNumber && <Text size="sm">Tracking: {o.trackingUrl ? <Anchor href={o.trackingUrl} target="_blank">{o.trackingNumber}</Anchor> : o.trackingNumber}</Text>}
                </Stack>
              )}
            </Card>
            <Card>
              <Text fw={700} mb="sm">Timeline</Text>
              <Timeline active={o.history.length - 1} bulletSize={14} lineWidth={2}>
                {o.history.map((h) => (
                  <Timeline.Item key={h.id} title={humanize(h.status)} color={h.status === 'CANCELLED' ? 'red' : undefined}>
                    {h.note && <Text size="xs">{h.note}</Text>}
                    <Text size="xs" c="dimmed">{h.adminName ?? 'Customer / system'} · {fmtDate(h.createdAt)}</Text>
                  </Timeline.Item>
                ))}
              </Timeline>
            </Card>
          </Stack>
        </Grid.Col>
      </Grid>

      <Modal opened={!!statusModal} onClose={() => setStatusModal(null)} title={`Mark as ${humanize(statusModal ?? '')}`}>
        <Stack>
          <Text size="sm" c="dimmed">{statusModal === 'CANCELLED' ? 'Stock is returned to inventory and the customer is notified.' : 'The customer gets a notification in the app.'}</Text>
          <Textarea label={statusModal === 'CANCELLED' ? 'Reason (shown to the customer)' : 'Note (optional, shown to the customer)'} required={statusModal === 'CANCELLED'} value={statusNote} onChange={(e) => setStatusNote(e.currentTarget.value)} />
          <Button color={statusModal === 'CANCELLED' ? 'red' : undefined} disabled={statusModal === 'CANCELLED' && !statusNote.trim()} onClick={setStatus}>Confirm</Button>
        </Stack>
      </Modal>
      <Modal opened={refundOpen} onClose={() => setRefundOpen(false)} title="Refund">
        <Stack>
          <Text size="sm" c="dimmed">{o.gatewayRefund ? 'The amount is refunded to the customer’s card through Tap.' : 'Record a refund you paid outside the app (e.g. cash or bank transfer).'} Up to {formatMoney(o.refundableMinor, o.currency)}.</Text>
          <MoneyInput label="Amount" currency={o.currency} value={refund.amount} onChange={(m) => setRefund({ ...refund, amount: m })} max={o.refundableMinor / 10 ** minorUnitOf(o.currency)} />
          <TextInput label="Reason" required value={refund.reason} onChange={(e) => setRefund({ ...refund, reason: e.currentTarget.value })} />
          <Switch label="Put the items back into stock" checked={refund.restock} onChange={(e) => setRefund({ ...refund, restock: e.currentTarget.checked })} />
          <AsyncButton color="orange" disabled={!refund.amount || refund.reason.trim().length < 2} onClick={async () => { await api.post(`/orders/${o.id}/refund`, { amountMinor: refund.amount, reason: refund.reason, restock: refund.restock }); ok('Refund recorded'); setRefundOpen(false); refetch(); }}>Refund</AsyncButton>
        </Stack>
      </Modal>
    </>
  );
}

