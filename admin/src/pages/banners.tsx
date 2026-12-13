import { useState } from 'react';
import { ActionIcon, Badge, Button, Card, Group, Image, Modal, SegmentedControl, Select, SimpleGrid, Stack, Switch, Text, TextInput } from '@mantine/core';
import { DateTimePicker } from '@mantine/dates';
import { useForm } from '@mantine/form';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconArrowDown, IconArrowUp, IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { confirm, EmptyState, fail, fmtDate, Loading, ok, PageHeader } from '../components/ui';
import { ImageField } from '../components/MediaPicker';
import { LinkPicker, LINK_TYPES } from '../components/LinkPicker';
import { iso } from './coupons';

const PLACEMENTS = [
  { value: 'home_hero', label: 'Home: top carousel' },
  { value: 'home_promo', label: 'Home: promotion strip' },
  { value: 'avocado', label: 'Avocado spotlight' },
];
type Urls = { thumb: string; card: string; detail: string } | null;
interface Banner { id: number; placement: string; title: string; subtitle: string | null; buttonLabel: string | null; linkType: string; linkValue: string | null; imageId: number | null; imageDarkId: number | null; image: Urls; imageDark: Urls; startsAt: string | null; endsAt: string | null; isActive: boolean; campaignId: number | null; live: boolean }
const blank = { placement: 'home_hero', title: '', subtitle: '', buttonLabel: '', linkType: 'NONE', linkValue: null as string | null, startsAt: null as string | null, endsAt: null as string | null, isActive: true, campaignId: null as number | null };

export default function Banners() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [placement, setPlacement] = useState('home_hero');
  const { data, isLoading } = useQuery({ queryKey: ['banners'], queryFn: () => api.get<Banner[]>('/banners') });
  const campaigns = useQuery({ queryKey: ['campaigns'], queryFn: () => api.get<{ id: number; name: string }[]>('/campaigns') });
  const [edit, setEdit] = useState<Banner | 'new' | null>(null);
  const [img, setImg] = useState<{ id: number | null; url: string | null }>({ id: null, url: null });
  const [imgDark, setImgDark] = useState<{ id: number | null; url: string | null }>({ id: null, url: null });
  const form = useForm({ initialValues: blank, validate: { title: (v) => (v.trim() ? null : 'Enter a title') } });
  if (isLoading || !data) return <Loading />;
  const list = data.filter((b) => b.placement === placement);
  const open = (b: Banner | 'new') => {
    setEdit(b);
    form.setValues(b === 'new' ? { ...blank, placement } : { ...blank, ...b, subtitle: b.subtitle ?? '', buttonLabel: b.buttonLabel ?? '' });
    setImg(b === 'new' ? { id: null, url: null } : { id: b.imageId, url: b.image?.card ?? null });
    setImgDark(b === 'new' ? { id: null, url: null } : { id: b.imageDarkId, url: b.imageDark?.card ?? null });
  };
  const move = async (i: number, d: number) => {
    const ids = list.map((b) => b.id);
    if (i + d < 0 || i + d >= ids.length) return;
    [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    try { await api.post('/banners/reorder', { ids }); qc.invalidateQueries({ queryKey: ['banners'] }); } catch (e) { fail(e); }
  };
  return (
    <>
      <PageHeader title="Banners" description="Promotional images in the app. Banners with no image use the brand colours. Sections without live banners are hidden in the app." actions={can('content', 'create') && <Button leftSection={<IconPlus size={16} />} onClick={() => open('new')}>New banner</Button>} />
      <SegmentedControl mb="md" value={placement} onChange={setPlacement} data={PLACEMENTS} />
      {list.length === 0 ? <EmptyState title="No banners here" hint="Add one to show it in the app." /> : (
        <SimpleGrid cols={{ base: 1, md: 2, xl: 3 }}>
          {list.map((b, i) => (
            <Card key={b.id} padding="sm">
              <Card.Section>{b.image ? <Image src={b.image.card} alt="" h={150} fit="cover" /> : <div style={{ height: 150, background: 'linear-gradient(135deg, var(--mantine-color-avocado-7), var(--mantine-color-sage-5))' }} />}</Card.Section>
              <Group justify="space-between" mt="sm">
                <div>
                  <Text fw={700}>{b.title}</Text>
                  <Text size="sm" c="dimmed">{b.subtitle}</Text>
                  <Text size="xs" c="dimmed" mt={4}>{LINK_TYPES.find((l) => l.value === b.linkType)?.label}{b.linkValue ? `: ${b.linkValue}` : ''}</Text>
                  <Text size="xs" c="dimmed">{b.startsAt || b.endsAt ? `${b.startsAt ? fmtDate(b.startsAt) : 'now'} → ${b.endsAt ? fmtDate(b.endsAt) : 'no end'}` : ''}</Text>
                </div>
                <Badge color={b.live ? 'avocado' : 'gray'} variant="light">{b.live ? 'Live' : b.isActive ? 'Scheduled' : 'Off'}</Badge>
              </Group>
              {can('content', 'edit') && (
                <Group gap={4} mt="sm" justify="flex-end">
                  <ActionIcon variant="subtle" aria-label="Move earlier" onClick={() => move(i, -1)}><IconArrowUp size={16} /></ActionIcon>
                  <ActionIcon variant="subtle" aria-label="Move later" onClick={() => move(i, 1)}><IconArrowDown size={16} /></ActionIcon>
                  <ActionIcon variant="subtle" aria-label="Edit" onClick={() => open(b)}><IconPencil size={16} /></ActionIcon>
                  {can('content', 'delete') && <ActionIcon variant="subtle" color="red" aria-label="Delete" onClick={() => confirm({ title: 'Delete banner?', message: 'It disappears from the app immediately.', danger: true, onConfirm: async () => { await api.del(`/banners/${b.id}`); qc.invalidateQueries({ queryKey: ['banners'] }); } })}><IconTrash size={16} /></ActionIcon>}
                </Group>
              )}
            </Card>
          ))}
        </SimpleGrid>
      )}
      <Modal opened={!!edit} onClose={() => setEdit(null)} title={edit === 'new' ? 'New banner' : 'Edit banner'} size="lg">
        <form onSubmit={form.onSubmit(async (v) => {
          const body = { ...v, subtitle: v.subtitle || null, buttonLabel: v.buttonLabel || null, imageId: img.id, imageDarkId: imgDark.id, startsAt: iso(v.startsAt), endsAt: iso(v.endsAt), linkValue: v.linkType === 'NONE' ? null : v.linkValue };
          try { if (edit === 'new') await api.post('/banners', body); else if (edit) await api.put(`/banners/${edit.id}`, body); ok('Saved. The app updates right away.'); setEdit(null); qc.invalidateQueries({ queryKey: ['banners'] }); } catch (e) { fail(e); }
        })}>
          <Stack>
            <Select label="Where" allowDeselect={false} data={PLACEMENTS} {...form.getInputProps('placement')} />
            <TextInput label="Title" required maxLength={160} {...form.getInputProps('title')} />
            <TextInput label="Subtitle" maxLength={300} {...form.getInputProps('subtitle')} />
            <TextInput label="Button text" placeholder="e.g. Shop now" maxLength={60} {...form.getInputProps('buttonLabel')} />
            <LinkPicker type={form.values.linkType} value={form.values.linkValue} onChange={(t, val) => form.setValues({ linkType: t, linkValue: val })} />
            <SimpleGrid cols={2}>
              <ImageField label="Image" description="Wide image, at least 1200×600" url={img.url} onChange={(m) => setImg({ id: m?.id ?? null, url: m?.urls.card ?? null })} />
              <ImageField label="Image for dark mode" description="Optional" url={imgDark.url} onChange={(m) => setImgDark({ id: m?.id ?? null, url: m?.urls.card ?? null })} />
            </SimpleGrid>
            <SimpleGrid cols={2}>
              <DateTimePicker label="Show from" clearable placeholder="Now" value={form.values.startsAt} onChange={(d) => form.setFieldValue('startsAt', d)} />
              <DateTimePicker label="Show until" clearable placeholder="No end" value={form.values.endsAt} onChange={(d) => form.setFieldValue('endsAt', d)} />
            </SimpleGrid>
            <Select label="Campaign" clearable data={(campaigns.data ?? []).map((c) => ({ value: String(c.id), label: c.name }))} value={form.values.campaignId ? String(form.values.campaignId) : null} onChange={(x) => form.setFieldValue('campaignId', x ? Number(x) : null)} />
            <Switch label="Active" {...form.getInputProps('isActive', { type: 'checkbox' })} />
            <Button type="submit">Save</Button>
          </Stack>
        </form>
      </Modal>
    </>
  );
}
