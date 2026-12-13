import { useNavigate } from 'react-router-dom';
import { Anchor, Button, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { IconDownload } from '@tabler/icons-react';
import { api } from '../api';
import { DataTable, fail, fmtDate, PageHeader } from '../components/ui';

interface Row { cartId: number; customerId: number; customer: string; email: string; items: string; updatedAt: string; reminderSentAt: string | null }

export default function AbandonedCarts() {
  const navigate = useNavigate();
  const { data, isLoading } = useQuery({ queryKey: ['abandoned-carts'], queryFn: () => api.get<Row[]>('/abandoned-carts') });
  return (
    <>
      <PageHeader title="Abandoned carts" description="Signed-in customers who left items in their cart in the last 30 days. A reminder is sent automatically if enabled in Store settings (only to customers who allow marketing)." actions={<Button variant="default" leftSection={<IconDownload size={16} />} onClick={() => api.download('/abandoned-carts', { format: 'csv' }, 'abandoned-carts.csv').catch(fail)}>Export CSV</Button>} />
      <DataTable rows={data} loading={isLoading} rowKey={(r) => r.cartId} columns={[
        { key: 'c', title: 'Customer', render: (r) => <><Anchor size="sm" fw={600} onClick={() => navigate(`/customers/${r.customerId}`)}>{r.customer}</Anchor><Text size="xs" c="dimmed">{r.email}</Text></> },
        { key: 'i', title: 'Items', render: (r) => <Text size="sm">{r.items}</Text> },
        { key: 'u', title: 'Last activity', render: (r) => <Text size="sm">{fmtDate(r.updatedAt)}</Text> },
        { key: 'r', title: 'Reminder', render: (r) => <Text size="sm">{r.reminderSentAt ? `Sent ${fmtDate(r.reminderSentAt)}` : 'Not sent'}</Text> },
      ]} />
    </>
  );
}
