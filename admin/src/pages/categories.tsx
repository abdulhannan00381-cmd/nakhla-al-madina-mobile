import { useState } from 'react';
import { ActionIcon, Badge, Button, Group, Image, Modal, Paper, Select, Stack, Switch, Text, Textarea, TextInput, Tooltip } from '@mantine/core';
import { useForm } from '@mantine/form';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconArrowDown, IconArrowUp, IconLock, IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
import { api, ApiError } from '../api';
import { useAuth } from '../auth';
import { fail, Loading, ok, PageHeader } from '../components/ui';
import { ImageField } from '../components/MediaPicker';

interface Cat { id: number; parentId: number | null; name: string; slug: string; description: string | null; imageId: number | null; image: string | null; sortOrder: number; isEnabled: boolean; systemKey: string | null; productCount: number; childCount: number }

function CategoryModal({ cat, cats, onClose }: { cat: Cat | 'new' | null; cats: Cat[]; onClose: () => void }) {
  const qc = useQueryClient();
  const editing = cat && cat !== 'new' ? cat : null;
  const [image, setImage] = useState<{ id: number | null; url: string | null }>({ id: editing?.imageId ?? null, url: editing?.image ?? null });
  const form = useForm({
    initialValues: { name: editing?.name ?? '', slug: editing?.slug ?? '', description: editing?.description ?? '', parentId: editing?.parentId ? String(editing.parentId) : null as string | null, isEnabled: editing?.isEnabled ?? true },
    validate: { name: (v) => (v.trim() ? null : 'Enter a name') },
  });
  return (
    <Modal opened={!!cat} onClose={onClose} title={editing ? `Edit ${editing.name}` : 'New category'}>
      <form
        onSubmit={form.onSubmit(async (v) => {
          const body = { ...v, slug: v.slug || undefined, description: v.description || null, parentId: v.parentId ? Number(v.parentId) : null, imageId: image.id };
          try {
            if (editing) await api.put(`/categories/${editing.id}`, body);
            else await api.post('/categories', body);
            ok('Saved');
            qc.invalidateQueries({ queryKey: ['categories'] });
            onClose();
          } catch (e) {
            fail(e);
          }
        })}
      >
        <Stack>
          <TextInput label="Name" required {...form.getInputProps('name')} />
          <TextInput label="URL name (slug)" placeholder="Created from the name" {...form.getInputProps('slug')} />
          <Textarea label="Description" autosize minRows={2} {...form.getInputProps('description')} />
          <Select label="Inside" placeholder="Top level" clearable data={cats.filter((c) => c.id !== editing?.id && !c.systemKey).map((c) => ({ value: String(c.id), label: c.name }))} {...form.getInputProps('parentId')} />
          <ImageField label="Image" description="Shown in the category tiles on the home screen" url={image.url} onChange={(m) => setImage({ id: m?.id ?? null, url: m?.urls.thumb ?? null })} />
          <Switch label="Visible in the app" {...form.getInputProps('isEnabled', { type: 'checkbox' })} />
          <Text size="xs" c="dimmed">Categories with no active products are hidden in the app automatically.</Text>
          <Group justify="flex-end">
            <Button type="submit">Save</Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

export default function Categories() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['categories'], queryFn: () => api.get<Cat[]>('/categories') });
  const [edit, setEdit] = useState<Cat | 'new' | null>(null);
  const [del, setDel] = useState<{ cat: Cat; message: string } | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  if (isLoading || !data) return <Loading />;

  const tree: { cat: Cat; depth: number }[] = [];
  const walk = (parent: number | null, depth: number) => data.filter((c) => c.parentId === parent).sort((a, b) => a.sortOrder - b.sortOrder).forEach((c) => { tree.push({ cat: c, depth }); walk(c.id, depth + 1); });
  walk(null, 0);

  const move = async (c: Cat, dir: -1 | 1) => {
    const siblings = data.filter((x) => x.parentId === c.parentId).sort((a, b) => a.sortOrder - b.sortOrder);
    const i = siblings.findIndex((x) => x.id === c.id);
    const j = i + dir;
    if (j < 0 || j >= siblings.length) return;
    [siblings[i], siblings[j]] = [siblings[j], siblings[i]];
    try {
      await api.post('/categories/reorder', { items: siblings.map((s, k) => ({ id: s.id, parentId: s.parentId, sortOrder: k })) });
      qc.invalidateQueries({ queryKey: ['categories'] });
    } catch (e) {
      fail(e);
    }
  };
  const remove = async (c: Cat, reassignTo?: string | null) => {
    try {
      await api.del(`/categories/${c.id}`, { reassignTo: reassignTo ?? undefined });
      ok('Category deleted');
      setDel(null);
      qc.invalidateQueries({ queryKey: ['categories'] });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'CATEGORY_NOT_EMPTY') setDel({ cat: c, message: e.message });
      else fail(e);
    }
  };

  return (
    <>
      <PageHeader title="Categories" description="How products are grouped in the app. Use the arrows to change the order customers see." actions={can('categories', 'create') && <Button leftSection={<IconPlus size={16} />} onClick={() => setEdit('new')}>New category</Button>} />
      <Paper withBorder>
        {tree.map(({ cat: c, depth }) => (
          <Group key={c.id} justify="space-between" px="md" py="sm" style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}>
            <Group gap="sm" pl={depth * 28}>
              {c.image ? <Image src={c.image} alt="" className="nk-thumb" /> : <div className="nk-thumb" />}
              <div>
                <Group gap={6}>
                  <Text fw={600}>{c.name}</Text>
                  {c.systemKey && <Tooltip label="Used by the app’s Avocado spotlight. It can be hidden but not deleted."><Badge size="xs" variant="light" leftSection={<IconLock size={10} />}>Collection</Badge></Tooltip>}
                  {!c.isEnabled && <Badge size="xs" color="gray">Hidden</Badge>}
                </Group>
                <Text size="xs" c="dimmed">{c.productCount} products{c.childCount ? ` · ${c.childCount} sub-categories` : ''}{c.systemKey === 'avocado' ? ' · filled automatically from products marked as avocado' : ''}</Text>
              </div>
            </Group>
            <Group gap={4}>
              {can('categories', 'edit') && (
                <>
                  <ActionIcon variant="subtle" aria-label="Move up" onClick={() => move(c, -1)}><IconArrowUp size={16} /></ActionIcon>
                  <ActionIcon variant="subtle" aria-label="Move down" onClick={() => move(c, 1)}><IconArrowDown size={16} /></ActionIcon>
                  <ActionIcon variant="subtle" aria-label="Edit" onClick={() => setEdit(c)}><IconPencil size={16} /></ActionIcon>
                </>
              )}
              {can('categories', 'delete') && !c.systemKey && <ActionIcon variant="subtle" color="red" aria-label="Delete" onClick={() => remove(c)}><IconTrash size={16} /></ActionIcon>}
            </Group>
          </Group>
        ))}
      </Paper>
      {edit && <CategoryModal key={edit === 'new' ? 'new' : edit.id} cat={edit} cats={data} onClose={() => setEdit(null)} />}
      <Modal opened={!!del} onClose={() => setDel(null)} title={`Delete ${del?.cat.name}`}>
        <Stack>
          <Text size="sm">{del?.message}</Text>
          <Select label="Move them to" data={data.filter((c) => c.id !== del?.cat.id).map((c) => ({ value: String(c.id), label: c.name }))} value={target} onChange={setTarget} />
          <Group justify="flex-end">
            <Button color="red" disabled={!target} onClick={() => del && remove(del.cat, target)}>Move and delete</Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
