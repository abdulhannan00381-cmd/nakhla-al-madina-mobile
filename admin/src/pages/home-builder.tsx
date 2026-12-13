import { useState } from 'react';
import { ActionIcon, Badge, Button, Group, Modal, MultiSelect, NumberInput, Paper, Select, Stack, Switch, Text, TextInput, ThemeIcon } from '@mantine/core';
import { useForm } from '@mantine/form';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DndContext, closestCenter, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { IconCategory, IconClock, IconGripVertical, IconLayoutGrid, IconPencil, IconPhoto, IconPlant2, IconPlus, IconSpeakerphone, IconTrash } from '@tabler/icons-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { confirm, fail, Loading, ok, PageHeader } from '../components/ui';

interface Section { id: number; type: string; title: string | null; subtitle: string | null; source: string | null; productIds: number[] | null; maxItems: number; layout: string; sortOrder: number; isEnabled: boolean }
const TYPES: Record<string, { label: string; icon: typeof IconPhoto; help: string }> = {
  hero: { label: 'Top banner carousel', icon: IconPhoto, help: 'Shows banners placed in “Home: top carousel”.' },
  avocado_spotlight: { label: 'Avocado spotlight', icon: IconPlant2, help: 'Products marked as avocado, with avocado banners.' },
  categories: { label: 'Category tiles', icon: IconCategory, help: 'All visible categories that have products.' },
  products: { label: 'Product row', icon: IconLayoutGrid, help: 'Products from a category, a collection, or a hand-picked list.' },
  promo_banners: { label: 'Promotion strip', icon: IconSpeakerphone, help: 'Shows banners placed in “Home: promotion strip”.' },
  recently_viewed: { label: 'Recently viewed', icon: IconClock, help: 'Shown to signed-in customers who have viewed products.' },
};
const FLAGS = [{ value: 'flag:featured', label: 'Featured products' }, { value: 'flag:best_seller', label: 'Best sellers' }, { value: 'flag:new_arrival', label: 'New arrivals' }, { value: 'flag:on_sale', label: 'On sale' }, { value: 'flag:avocado', label: 'Avocado products' }];

function Row({ s, onEdit, onToggle, onDelete, sourceLabel }: { s: Section; onEdit: () => void; onToggle: (on: boolean) => void; onDelete: () => void; sourceLabel: string }) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: s.id });
  const t = TYPES[s.type];
  return (
    <Paper ref={setNodeRef} withBorder p="sm" style={{ transform: CSS.Transform.toString(transform), transition, opacity: s.isEnabled ? 1 : 0.55 }}>
      <Group justify="space-between" wrap="nowrap">
        <Group wrap="nowrap">
          <ActionIcon variant="subtle" color="gray" aria-label="Drag to reorder" {...attributes} {...listeners} style={{ cursor: 'grab' }}><IconGripVertical size={18} /></ActionIcon>
          <ThemeIcon variant="light" size="lg"><t.icon size={18} /></ThemeIcon>
          <div>
            <Text fw={600}>{s.title || t.label}</Text>
            <Text size="xs" c="dimmed">{t.label}{s.type === 'products' ? ` · ${sourceLabel}` : ''} · up to {s.maxItems} · {s.layout}</Text>
          </div>
        </Group>
        <Group gap={6} wrap="nowrap">
          <Switch checked={s.isEnabled} onChange={(e) => onToggle(e.currentTarget.checked)} aria-label="Show on home screen" />
          <ActionIcon variant="subtle" aria-label="Edit" onClick={onEdit}><IconPencil size={16} /></ActionIcon>
          <ActionIcon variant="subtle" color="red" aria-label="Delete" onClick={onDelete}><IconTrash size={16} /></ActionIcon>
        </Group>
      </Group>
    </Paper>
  );
}

export default function HomeBuilder() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['home-sections'], queryFn: () => api.get<Section[]>('/home-sections') });
  const cats = useQuery({ queryKey: ['categories'], queryFn: () => api.get<{ id: number; name: string }[]>('/categories') });
  const [psearch, setPsearch] = useState('');
  const products = useQuery({ queryKey: ['products', 'home', psearch], queryFn: () => api.get<{ items: { id: number; name: string }[] }>('/products', { q: psearch, status: 'ACTIVE', pageSize: 50 }) });
  const [edit, setEdit] = useState<Section | 'new' | null>(null);
  const form = useForm({ initialValues: { type: 'products', title: '', subtitle: '', source: 'flag:featured' as string | null, productIds: [] as string[], maxItems: 10 as number | string, layout: 'rail', isEnabled: true } });
  if (isLoading || !data) return <Loading />;
  const editable = can('content', 'edit');
  const sourceLabel = (src: string | null) => (src?.startsWith('category:') ? `Category: ${cats.data?.find((c) => c.id === Number(src.slice(9)))?.name ?? '?'}` : src === 'manual' ? 'Hand-picked' : FLAGS.find((f) => f.value === src)?.label ?? '');
  const save = async (s: Section, patch: Partial<Section>) => {
    const { id: _i, sortOrder: _o, ...rest } = { ...s, ...patch };
    try { await api.put(`/home-sections/${s.id}`, rest); qc.invalidateQueries({ queryKey: ['home-sections'] }); } catch (e) { fail(e); }
  };
  const onDragEnd = async (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const ids = data.map((s) => s.id);
    const next = arrayMove(ids, ids.indexOf(Number(e.active.id)), ids.indexOf(Number(e.over.id)));
    qc.setQueryData(['home-sections'], next.map((id) => data.find((s) => s.id === id)));
    try { await api.post('/home-sections/reorder', { ids: next }); ok('Order saved. The app home screen updates right away.'); } catch (err) { fail(err); }
    qc.invalidateQueries({ queryKey: ['home-sections'] });
  };
  const open = (s: Section | 'new') => {
    setEdit(s);
    form.setValues(s === 'new' ? { type: 'products', title: '', subtitle: '', source: 'flag:featured', productIds: [], maxItems: 10, layout: 'rail', isEnabled: true } : { type: s.type, title: s.title ?? '', subtitle: s.subtitle ?? '', source: s.source, productIds: (s.productIds ?? []).map(String), maxItems: s.maxItems, layout: s.layout, isEnabled: s.isEnabled });
  };
  const v = form.values;
  return (
    <>
      <PageHeader title="Home screen" description="Arrange what customers see on the app’s home screen. Drag to reorder. Sections with nothing to show are hidden automatically." actions={can('content', 'create') && <Button leftSection={<IconPlus size={16} />} onClick={() => open('new')}>Add section</Button>} />
      <DndContext collisionDetection={closestCenter} onDragEnd={editable ? onDragEnd : undefined}>
        <SortableContext items={data.map((s) => s.id)} strategy={verticalListSortingStrategy}>
          <Stack gap="xs" maw={760}>
            {data.map((s) => (
              <Row key={s.id} s={s} sourceLabel={sourceLabel(s.source)} onEdit={() => open(s)} onToggle={(on) => save(s, { isEnabled: on })} onDelete={() => confirm({ title: 'Remove section?', message: 'It disappears from the home screen.', danger: true, onConfirm: async () => { await api.del(`/home-sections/${s.id}`); qc.invalidateQueries({ queryKey: ['home-sections'] }); } })} />
            ))}
          </Stack>
        </SortableContext>
      </DndContext>
      <Modal opened={!!edit} onClose={() => setEdit(null)} title={edit === 'new' ? 'Add section' : 'Edit section'}>
        <form onSubmit={form.onSubmit(async (x) => {
          const body = { type: x.type, title: x.title || null, subtitle: x.subtitle || null, source: x.type === 'products' ? x.source : null, productIds: x.source === 'manual' ? x.productIds.map(Number) : null, maxItems: Number(x.maxItems), layout: x.layout, isEnabled: x.isEnabled };
          try { if (edit === 'new') await api.post('/home-sections', body); else if (edit) await api.put(`/home-sections/${edit.id}`, body); ok('Saved'); setEdit(null); qc.invalidateQueries({ queryKey: ['home-sections'] }); } catch (e) { fail(e); }
        })}>
          <Stack>
            <Select label="Section type" allowDeselect={false} data={Object.entries(TYPES).map(([value, t]) => ({ value, label: t.label }))} {...form.getInputProps('type')} />
            <Text size="xs" c="dimmed">{TYPES[v.type]?.help}</Text>
            <TextInput label="Heading" placeholder="Optional" {...form.getInputProps('title')} />
            <TextInput label="Sub-heading" placeholder="Optional" {...form.getInputProps('subtitle')} />
            {v.type === 'products' && (
              <>
                <Select label="Products from" allowDeselect={false} data={[...FLAGS, ...(cats.data ?? []).map((c) => ({ value: `category:${c.id}`, label: `Category: ${c.name}` })), { value: 'manual', label: 'Hand-picked products' }]} {...form.getInputProps('source')} />
                {v.source === 'manual' && <MultiSelect label="Products" searchable searchValue={psearch} onSearchChange={setPsearch} data={(products.data?.items ?? []).map((p) => ({ value: String(p.id), label: p.name }))} {...form.getInputProps('productIds')} />}
              </>
            )}
            <Group grow>
              <NumberInput label="Maximum items" min={1} max={30} {...form.getInputProps('maxItems')} />
              <Select label="Layout" allowDeselect={false} data={[{ value: 'rail', label: 'Horizontal row' }, { value: 'grid', label: 'Grid' }, { value: 'feature', label: 'Large feature' }]} {...form.getInputProps('layout')} />
            </Group>
            <Switch label="Visible" {...form.getInputProps('isEnabled', { type: 'checkbox' })} />
            {v.type === 'hero' || v.type === 'promo_banners' ? <Badge variant="light">Manage the pictures under Marketing → Banners</Badge> : null}
            <Button type="submit">Save</Button>
          </Stack>
        </form>
      </Modal>
    </>
  );
}
