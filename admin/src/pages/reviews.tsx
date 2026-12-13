import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ActionIcon, Anchor, Group, Rating, SegmentedControl, Text } from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconCheck, IconTrash, IconX } from '@tabler/icons-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { confirm, DataTable, fail, fmtDate, PageHeader, StatusBadge } from '../components/ui';

interface R { id: number; rating: number; title: string | null; body: string | null; status: string; createdAt: string; product: { id: number; name: string }; customer: { id: number; name: string; email: string } }

export default function Reviews() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [status, setStatus] = useState('PENDING');
  const [page, setPage] = useState(1);
  const { data, isLoading } = useQuery({ queryKey: ['reviews', status, page], queryFn: () => api.get<{ items: R[]; total: number }>('/reviews', { status: status === 'all' ? undefined : status, page }) });
  const moderate = async (r: R, s: string) => {
    try { await api.post(`/reviews/${r.id}/moderate`, { status: s }); qc.invalidateQueries({ queryKey: ['reviews'] }); } catch (e) { fail(e); }
  };
  return (
    <>
      <PageHeader title="Reviews" description="Customers can review products they have bought. Approved reviews appear in the app and update the product rating." />
      <SegmentedControl mb="md" value={status} onChange={(v) => { setStatus(v); setPage(1); }} data={[{ value: 'PENDING', label: 'Waiting' }, { value: 'APPROVED', label: 'Approved' }, { value: 'REJECTED', label: 'Rejected' }, { value: 'all', label: 'All' }]} />
      <DataTable
        rows={data?.items}
        loading={isLoading}
        total={data?.total}
        page={page}
        pageSize={50}
        onPage={setPage}
        columns={[
          { key: 'r', title: 'Review', render: (r) => <><Rating value={r.rating} readOnly size="xs" /><Text size="sm" fw={600}>{r.title}</Text><Text size="sm">{r.body}</Text></> },
          { key: 'p', title: 'Product', render: (r) => <Anchor size="sm" onClick={() => navigate(`/products/${r.product.id}`)}>{r.product.name}</Anchor> },
          { key: 'c', title: 'Customer', render: (r) => <><Text size="sm">{r.customer.name}</Text><Text size="xs" c="dimmed">Verified purchase</Text></> },
          { key: 's', title: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          { key: 'd', title: 'Date', render: (r) => <Text size="xs">{fmtDate(r.createdAt)}</Text> },
          { key: 'a', title: '', align: 'right', render: (r) => (
            <Group gap={4} justify="flex-end" wrap="nowrap">
              {can('reviews', 'edit') && r.status !== 'APPROVED' && <ActionIcon color="avocado" variant="light" aria-label="Approve" onClick={() => moderate(r, 'APPROVED')}><IconCheck size={16} /></ActionIcon>}
              {can('reviews', 'edit') && r.status !== 'REJECTED' && <ActionIcon color="orange" variant="light" aria-label="Reject" onClick={() => moderate(r, 'REJECTED')}><IconX size={16} /></ActionIcon>}
              {can('reviews', 'delete') && <ActionIcon color="red" variant="subtle" aria-label="Delete" onClick={() => confirm({ title: 'Delete review?', message: 'This cannot be undone.', danger: true, onConfirm: async () => { await api.del(`/reviews/${r.id}`); qc.invalidateQueries({ queryKey: ['reviews'] }); } })}><IconTrash size={16} /></ActionIcon>}
            </Group>
          ) },
        ]}
      />
      {data && data.items.length === 0 && status === 'PENDING' && <Text c="dimmed" size="sm" mt="sm">No reviews waiting for approval.</Text>}
    </>
  );
}
