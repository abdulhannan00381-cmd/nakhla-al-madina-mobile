import { useNavigate } from 'react-router-dom';
import { Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { DataTable, fmtDate, PageHeader, StatusBadge } from '../components/ui';

interface P { id: number; slug: string; title: string; status: string; publishedAt: string | null; updatedAt: string }

export default function Pages() {
  const navigate = useNavigate();
  const { data, isLoading } = useQuery({ queryKey: ['pages'], queryFn: () => api.get<P[]>('/pages') });
  return (
    <>
      <PageHeader title="Pages" description="Information pages in the app’s Account menu (About, FAQ, policies). Only published pages are shown in the app. App stores require a published Privacy Policy." />
      <DataTable rows={data} loading={isLoading} onRowClick={(p) => navigate(`/pages/${p.id}`)} columns={[
        { key: 't', title: 'Page', render: (p) => <><Text fw={600} size="sm">{p.title}</Text><Text size="xs" c="dimmed">/{p.slug}</Text></> },
        { key: 's', title: 'Status', render: (p) => <StatusBadge status={p.status} /> },
        { key: 'p', title: 'Published', render: (p) => <Text size="sm">{fmtDate(p.publishedAt)}</Text> },
        { key: 'u', title: 'Last edited', render: (p) => <Text size="sm" c="dimmed">{fmtDate(p.updatedAt)}</Text> },
      ]} />
    </>
  );
}
