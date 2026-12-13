import { useRef, useState } from 'react';
import { ActionIcon, Badge, Button, Card, Group, Image, Modal, SegmentedControl, SimpleGrid, Stack, Text, TextInput, Pagination, CopyButton } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconCopy, IconReplace, IconSearch, IconTrash } from '@tabler/icons-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { confirm, EmptyState, fail, fmtDate, Loading, ok, PageHeader } from '../components/ui';
import { MediaDropzone, type MediaItem } from '../components/MediaPicker';

export default function MediaLibrary() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [dq] = useDebouncedValue(q, 250);
  const [unused, setUnused] = useState('all');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<MediaItem | null>(null);
  const [alt, setAlt] = useState('');
  const replaceInput = useRef<HTMLInputElement>(null);
  const { data, isLoading } = useQuery({ queryKey: ['media', dq, unused, page], queryFn: () => api.get<{ total: number; items: MediaItem[] }>('/media', { q: dq, unused: unused === 'unused' ? 'true' : undefined, page, pageSize: 40 }) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['media'] });

  return (
    <>
      <PageHeader title="Media library" description="All images used by products, categories and banners. Replacing an image updates it everywhere." />
      {can('media', 'create') && <MediaDropzone />}
      <Group my="md">
        <TextInput leftSection={<IconSearch size={16} />} placeholder="Search by name or alt text" value={q} onChange={(e) => { setQ(e.currentTarget.value); setPage(1); }} w={300} />
        <SegmentedControl value={unused} onChange={(v) => { setUnused(v); setPage(1); }} data={[{ value: 'all', label: 'All' }, { value: 'unused', label: 'Not used' }]} />
      </Group>
      {isLoading ? <Loading /> : !data?.items.length ? <EmptyState title="No images" /> : (
        <SimpleGrid cols={{ base: 2, sm: 4, lg: 6 }}>
          {data.items.map((m) => (
            <Card key={m.id} p="xs" className="nk-clickable" onClick={() => { setOpen(m); setAlt(m.altText ?? ''); }}>
              <Image src={m.urls.thumb} alt={m.altText ?? ''} h={120} fit="contain" bg="var(--nk-tile)" radius="sm" />
              <Text size="xs" mt={6} truncate fw={600}>{m.altText || m.originalName}</Text>
              <Group gap={4}>
                <Text size="xs" c="dimmed">{m.width}×{m.height}</Text>
                {m.usageCount === 0 && <Badge size="xs" color="gray">unused</Badge>}
              </Group>
            </Card>
          ))}
        </SimpleGrid>
      )}
      {data && data.total > 40 && <Group justify="center" mt="md"><Pagination total={Math.ceil(data.total / 40)} value={page} onChange={setPage} /></Group>}
      <Modal opened={!!open} onClose={() => setOpen(null)} title={open?.originalName} size="lg">
        {open && (
          <Stack>
            <Image src={open.urls.detail} alt={open.altText ?? ''} mah={360} fit="contain" bg="var(--nk-tile)" radius="md" />
            <Text size="sm" c="dimmed">{open.width}×{open.height} px · uploaded {fmtDate(open.createdAt)} · used {open.usageCount} time(s)</Text>
            {open.width < 1000 && <Text size="sm" c="orange">This image is smaller than 1000 px. It looks fine in lists but may appear soft on large screens.</Text>}
            <Group align="flex-end">
              <TextInput label="Alt text" description="Describes the image for screen readers" value={alt} onChange={(e) => setAlt(e.currentTarget.value)} style={{ flex: 1 }} disabled={!can('media', 'edit')} />
              {can('media', 'edit') && <Button onClick={async () => { try { await api.patch(`/media/${open.id}`, { altText: alt || null }); ok('Saved'); refresh(); } catch (e) { fail(e); } }}>Save</Button>}
            </Group>
            <Group justify="space-between">
              <CopyButton value={open.urls.orig}>{({ copied, copy }) => <Button variant="default" leftSection={<IconCopy size={16} />} onClick={copy}>{copied ? 'Copied' : 'Copy link'}</Button>}</CopyButton>
              <Group>
                {can('media', 'edit') && (
                  <>
                    <input ref={replaceInput} type="file" accept="image/*" hidden onChange={async (e) => {
                      const f = e.currentTarget.files?.[0];
                      if (!f) return;
                      try { await api.upload(`/media/${open.id}/replace`, [f]); ok('Image replaced everywhere it is used'); refresh(); setOpen(null); } catch (err) { fail(err); }
                    }} />
                    <Button variant="default" leftSection={<IconReplace size={16} />} onClick={() => replaceInput.current?.click()}>Replace file</Button>
                  </>
                )}
                {can('media', 'delete') && (
                  <ActionIcon size="lg" variant="light" color="red" aria-label="Delete image" onClick={() => confirm({ title: 'Delete image?', message: 'The image file is removed permanently.', danger: true, confirmLabel: 'Delete', onConfirm: async () => { await api.del(`/media/${open.id}`); ok('Deleted'); refresh(); setOpen(null); } })}>
                    <IconTrash size={18} />
                  </ActionIcon>
                )}
              </Group>
            </Group>
          </Stack>
        )}
      </Modal>
    </>
  );
}
