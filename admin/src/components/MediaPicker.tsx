import { useState } from 'react';
import { ActionIcon, Button, Group, Image, Modal, Paper, SimpleGrid, Stack, Text, TextInput, UnstyledButton } from '@mantine/core';
import { Dropzone, IMAGE_MIME_TYPE } from '@mantine/dropzone';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconPhotoPlus, IconSearch, IconUpload, IconX } from '@tabler/icons-react';
import { api } from '../api';
import { fail, Loading, ok } from './ui';

export interface MediaItem {
  id: number;
  originalName: string;
  altText: string | null;
  width: number;
  height: number;
  sizeBytes: number;
  createdAt: string;
  usageCount: number;
  urls: { thumb: string; card: string; detail: string; orig: string };
}

export function useMediaUpload() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const upload = async (files: File[]) => {
    setBusy(true);
    try {
      const r = (await api.upload<{ items: { id: number; duplicate?: boolean }[] }>('/media', files)).items;
      qc.invalidateQueries({ queryKey: ['media'] });
      ok(r.some((x) => x.duplicate) ? 'Uploaded (identical images were reused)' : `${r.length} image${r.length > 1 ? 's' : ''} uploaded`);
      return r;
    } catch (e) {
      fail(e);
      return [];
    } finally {
      setBusy(false);
    }
  };
  return { upload, busy };
}

export function MediaDropzone({ onUploaded }: { onUploaded?: (ids: number[]) => void }) {
  const { upload, busy } = useMediaUpload();
  return (
    <Dropzone loading={busy} accept={[...IMAGE_MIME_TYPE, 'image/heic', 'image/heif']} maxSize={8 * 1024 * 1024} onDrop={async (files) => onUploaded?.((await upload(files)).map((r) => r.id))} onReject={() => fail(new Error('Only images up to 8 MB'))}>
      <Group justify="center" gap="md" mih={90} style={{ pointerEvents: 'none' }}>
        <Dropzone.Accept>
          <IconUpload size={32} />
        </Dropzone.Accept>
        <Dropzone.Reject>
          <IconX size={32} />
        </Dropzone.Reject>
        <Dropzone.Idle>
          <IconPhotoPlus size={32} stroke={1.4} />
        </Dropzone.Idle>
        <div>
          <Text fw={600}>Drop images here or click to choose</Text>
          <Text size="xs" c="dimmed">
            JPEG, PNG, WebP, AVIF or HEIC · up to 8 MB · at least 64 px. Converted to WebP automatically.
          </Text>
        </div>
      </Group>
    </Dropzone>
  );
}

/** Modal for choosing one or several images from the library (with upload). */
export function MediaPicker({ opened, onClose, onPick, multiple = false }: { opened: boolean; onClose: () => void; onPick: (items: MediaItem[]) => void; multiple?: boolean }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<MediaItem[]>([]);
  const { data, isLoading } = useQuery({ queryKey: ['media', 'picker', q], queryFn: () => api.get<{ items: MediaItem[] }>('/media', { q, pageSize: 60 }), enabled: opened });
  const toggle = (m: MediaItem) => {
    if (!multiple) return setSel([m]);
    setSel((s) => (s.some((x) => x.id === m.id) ? s.filter((x) => x.id !== m.id) : [...s, m]));
  };
  return (
    <Modal opened={opened} onClose={onClose} title="Choose image" size="xl">
      <Stack>
        <MediaDropzone />
        <TextInput leftSection={<IconSearch size={16} />} placeholder="Search by name or alt text" value={q} onChange={(e) => setQ(e.currentTarget.value)} />
        {isLoading ? (
          <Loading />
        ) : (
          <SimpleGrid cols={{ base: 3, sm: 5 }} spacing="sm">
            {data?.items.map((m) => {
              const on = sel.some((x) => x.id === m.id);
              return (
                <UnstyledButton key={m.id} onClick={() => toggle(m)} aria-pressed={on}>
                  <Paper withBorder p={4} style={{ outline: on ? '3px solid var(--mantine-primary-color-filled)' : undefined }}>
                    <Image src={m.urls.thumb} alt={m.altText ?? ''} h={96} fit="contain" bg="var(--nk-tile)" radius="sm" />
                    <Text size="xs" truncate mt={4}>
                      {m.altText || m.originalName}
                    </Text>
                  </Paper>
                </UnstyledButton>
              );
            })}
          </SimpleGrid>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!sel.length}
            onClick={() => {
              onPick(sel);
              setSel([]);
              onClose();
            }}
          >
            Use {sel.length > 1 ? `${sel.length} images` : 'image'}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** A single image field: preview + choose + clear. */
export function ImageField({ label, url, onChange, description }: { label: string; url: string | null | undefined; onChange: (m: MediaItem | null) => void; description?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Stack gap={4}>
      <Text size="sm" fw={500}>
        {label}
      </Text>
      {description && (
        <Text size="xs" c="dimmed">
          {description}
        </Text>
      )}
      <Group>
        {url ? <Image src={url} alt="" w={120} h={80} fit="contain" bg="var(--nk-tile)" radius="md" /> : <Paper withBorder w={120} h={80} />}
        <Button variant="light" size="xs" onClick={() => setOpen(true)}>
          {url ? 'Change' : 'Choose'}
        </Button>
        {url && (
          <ActionIcon variant="subtle" color="red" aria-label="Remove image" onClick={() => onChange(null)}>
            <IconX size={16} />
          </ActionIcon>
        )}
      </Group>
      <MediaPicker opened={open} onClose={() => setOpen(false)} onPick={(m) => onChange(m[0] ?? null)} />
    </Stack>
  );
}
