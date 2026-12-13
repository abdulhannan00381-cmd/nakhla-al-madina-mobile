import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Accordion, ActionIcon, Alert, Anchor, Badge, Button, Card, Grid, Group, Image, MultiSelect, NumberInput, Paper, Radio, Select, SimpleGrid, Stack, Switch, TagsInput, Text, Textarea, TextInput, Tooltip,
} from '@mantine/core';
import { DateTimePicker } from '@mantine/dates';
import { useForm } from '@mantine/form';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DndContext, closestCenter, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, rectSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { IconArrowLeft, IconCopy, IconExternalLink, IconPhotoPlus, IconPlus, IconTrash, IconX, IconRestore, IconClockDollar } from '@tabler/icons-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { formatMoney } from '../money';
import { confirm, fail, fmtDate, Loading, MoneyInput, ok, PageHeader, Section, StatusBadge } from '../components/ui';
import { MediaPicker } from '../components/MediaPicker';

const UNITS = ['PIECE', 'KG', 'G', 'BOX', 'TRAY', 'CRATE', 'BUNCH', 'PACK', 'DOZEN', 'CARTON'];
const unitLabel = (u: string) => u.charAt(0) + u.slice(1).toLowerCase();

interface Variant {
  id?: number; name: string | null; sku: string | null; barcode: string | null; unit: string | null; unitQuantity: number | null;
  priceMinor: number | null; compareAtMinor: number | null; salePriceMinor: number | null; saleStartsAt: string | null; saleEndsAt: string | null;
  trackStock: boolean; stockQty?: number; initialStock?: number; lowStockThreshold: number; minOrderQty: number; maxOrderQty: number | null; isDefault: boolean; isActive: boolean;
  groupPrices: { groupId: number; priceMinor: number | null }[];
  tierPrices: { groupId: number | null; minQty: number; priceMinor: number | null }[];
  countryPrices: { countryCode: string; priceMinor: number | null }[];
  priceSchedules?: { id: number; newPriceMinor: number; effectiveAt: string }[];
}
interface ProductForm {
  name: string; slug: string; shortDescription: string; description: string; status: string; isFeatured: boolean; isBestSeller: boolean; isNewArrival: boolean; isAvocado: boolean;
  variety: string; origin: string; weightText: string; packagingText: string; tags: string[]; outOfStockBehavior: string; categoryIds: string[]; primaryCategoryId: string | null;
  images: { mediaId: number; thumb: string; alt: string | null }[]; relatedIds: string[]; variants: Variant[];
}
interface ProductDto extends Omit<ProductForm, 'categoryIds' | 'primaryCategoryId' | 'images' | 'relatedIds' | 'shortDescription' | 'description' | 'variety' | 'origin' | 'weightText' | 'packagingText'> {
  id: number; deletedAt: string | null; externalUrl: string | null; ratingAvg: number; ratingCount: number; salesCount: number; categoryIds: number[]; primaryCategoryId: number | null;
  shortDescription: string | null; description: string | null; variety: string | null; origin: string | null; weightText: string | null; packagingText: string | null;
  images: { mediaId: number; thumb: string; alt: string | null }[]; related: { id: number; name: string }[];
}

const blankVariant = (isDefault: boolean): Variant => ({
  name: null, sku: null, barcode: null, unit: null, unitQuantity: null, priceMinor: null, compareAtMinor: null, salePriceMinor: null, saleStartsAt: null, saleEndsAt: null,
  trackStock: false, initialStock: 0, lowStockThreshold: 5, minOrderQty: 1, maxOrderQty: null, isDefault, isActive: true, groupPrices: [], tierPrices: [], countryPrices: [],
});
const emptyForm: ProductForm = {
  name: '', slug: '', shortDescription: '', description: '', status: 'DRAFT', isFeatured: false, isBestSeller: false, isNewArrival: false, isAvocado: false, variety: '', origin: '', weightText: '', packagingText: '',
  tags: [], outOfStockBehavior: 'SHOW_UNAVAILABLE', categoryIds: [], primaryCategoryId: null, images: [], relatedIds: [], variants: [blankVariant(true)],
};
const iso = (v: string | Date | null) => (v ? new Date(v).toISOString() : null);

function SortableImage({ img, onRemove, first }: { img: { mediaId: number; thumb: string; alt: string | null }; onRemove: () => void; first: boolean }) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: img.mediaId });
  return (
    <Paper ref={setNodeRef} withBorder p={4} pos="relative" style={{ transform: CSS.Transform.toString(transform), transition, cursor: 'grab' }} {...attributes} {...listeners}>
      <Image src={img.thumb} alt={img.alt ?? ''} h={100} fit="contain" bg="var(--nk-tile)" radius="sm" />
      {first && <Badge size="xs" pos="absolute" top={6} left={6}>Main</Badge>}
      <ActionIcon size="sm" color="red" variant="filled" pos="absolute" top={6} right={6} aria-label="Remove image" onPointerDown={(e) => e.stopPropagation()} onClick={onRemove}>
        <IconX size={12} />
      </ActionIcon>
    </Paper>
  );
}

function ScheduleRow({ variantId, onDone }: { variantId: number; onDone: () => void }) {
  const [price, setPrice] = useState<number | null>(null);
  const [at, setAt] = useState<string | null>(null);
  return (
    <Group align="flex-end" gap="xs">
      <MoneyInput label="New price" value={price} onChange={setPrice} w={150} />
      <DateTimePicker label="Takes effect" value={at} onChange={(v) => setAt(v)} minDate={new Date()} w={210} placeholder="Pick date & time" />
      <Button
        variant="light"
        disabled={!price || !at}
        onClick={async () => {
          try {
            await api.post(`/variants/${variantId}/price-schedules`, { newPriceMinor: price, effectiveAt: iso(at) });
            ok('Price change scheduled');
            setPrice(null);
            setAt(null);
            onDone();
          } catch (e) {
            fail(e);
          }
        }}
      >
        Schedule
      </Button>
    </Group>
  );
}

export default function ProductEdit() {
  const { id } = useParams();
  const isNew = id === 'new';
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { can } = useAuth();
  const canEdit = can('products', isNew ? 'create' : 'edit');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [relatedSearch, setRelatedSearch] = useState('');

  const product = useQuery({ queryKey: ['product', id], queryFn: () => api.get<ProductDto>(`/products/${id}`), enabled: !isNew });
  const cats = useQuery({ queryKey: ['categories'], queryFn: () => api.get<{ id: number; name: string; systemKey: string | null }[]>('/categories') });
  const groups = useQuery({ queryKey: ['customer-groups'], queryFn: () => api.get<{ id: number; name: string }[]>('/customer-groups') });
  const countries = useQuery({ queryKey: ['countries'], queryFn: () => api.get<{ code: string; name: string; localCurrency: string; pricingMode: string; isEnabled: boolean }[]>('/countries') });
  const relatedOptions = useQuery({ queryKey: ['products', 'related', relatedSearch], queryFn: () => api.get<{ items: { id: number; name: string }[] }>('/products', { q: relatedSearch, pageSize: 50, status: 'all' }) });

  const form = useForm<ProductForm>({
    initialValues: emptyForm,
    validate: {
      name: (v) => (v.trim() ? null : 'Enter a product name'),
      variants: {
        priceMinor: (v) => (v && v > 0 ? null : 'Enter a price'),
        salePriceMinor: (v, all, path) => {
          const i = Number(path.split('.')[1]);
          const p = all.variants[i]?.priceMinor;
          return v != null && p != null && v >= p ? 'Sale price must be lower than the price' : null;
        },
      },
    },
  });

  useEffect(() => {
    const p = product.data;
    if (!p) return;
    form.setValues({
      name: p.name, slug: p.slug, shortDescription: p.shortDescription ?? '', description: p.description ?? '', status: p.status, isFeatured: p.isFeatured, isBestSeller: p.isBestSeller, isNewArrival: p.isNewArrival,
      isAvocado: p.isAvocado, variety: p.variety ?? '', origin: p.origin ?? '', weightText: p.weightText ?? '', packagingText: p.packagingText ?? '', tags: p.tags, outOfStockBehavior: p.outOfStockBehavior,
      categoryIds: p.categoryIds.map(String), primaryCategoryId: p.primaryCategoryId ? String(p.primaryCategoryId) : null, images: p.images, relatedIds: p.related.map((r) => String(r.id)),
      variants: p.variants.filter((v) => v.isActive || v.sku !== null || p.variants.length === 1),
    });
    form.resetDirty();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product.data]);

  const avocadoCat = cats.data?.find((c) => c.systemKey === 'avocado');
  const categoryOptions = (cats.data ?? []).filter((c) => c.systemKey !== 'avocado').map((c) => ({ value: String(c.id), label: c.name }));
  const relatedData = useMemo(() => {
    const m = new Map<string, string>();
    product.data?.related.forEach((r) => m.set(String(r.id), r.name));
    relatedOptions.data?.items.forEach((r) => r.id !== product.data?.id && m.set(String(r.id), r.name));
    return [...m].map(([value, label]) => ({ value, label }));
  }, [product.data, relatedOptions.data]);
  const localCountries = (countries.data ?? []).filter((c) => c.pricingMode === 'LOCAL');

  if (!isNew && product.isLoading) return <Loading />;
  const p = product.data;
  const v = form.values;

  const save = form.onSubmit(async (values) => {
    setSaving(true);
    const body = {
      ...values,
      slug: values.slug || undefined,
      categoryIds: values.categoryIds.filter((c) => !avocadoCat || c !== String(avocadoCat.id)).map(Number),
      primaryCategoryId: values.primaryCategoryId ? Number(values.primaryCategoryId) : null,
      imageMediaIds: values.images.map((i) => i.mediaId),
      relatedIds: values.relatedIds.map(Number),
      variants: values.variants.map((x) => ({
        ...x,
        saleStartsAt: iso(x.saleStartsAt), saleEndsAt: iso(x.saleEndsAt),
        groupPrices: x.groupPrices.filter((g) => g.priceMinor != null),
        tierPrices: x.tierPrices.filter((t) => t.priceMinor != null && t.minQty >= 2),
        countryPrices: x.countryPrices.filter((c) => c.priceMinor != null),
      })),
    };
    try {
      const r = isNew ? await api.post<{ id: number }>('/products', body) : await api.put<{ id: number }>(`/products/${id}`, body);
      ok(isNew ? 'Product created' : 'Saved. The app shows the change right away.');
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['product', String(r.id)] });
      if (isNew) navigate(`/products/${r.id}`, { replace: true });
    } catch (e) {
      fail(e);
    } finally {
      setSaving(false);
    }
  });

  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const ids = v.images.map((i) => i.mediaId);
    form.setFieldValue('images', arrayMove(v.images, ids.indexOf(Number(e.active.id)), ids.indexOf(Number(e.over.id))));
  };

  return (
    <form onSubmit={save}>
      <Group mb="xs">
        <Anchor size="sm" onClick={() => navigate('/products')}>
          <Group gap={4}><IconArrowLeft size={14} /> Products</Group>
        </Anchor>
      </Group>
      <PageHeader
        title={isNew ? 'New product' : v.name || 'Product'}
        description={
          p ? (
            <Group gap="xs">
              {p.deletedAt ? <Badge color="red">In trash</Badge> : <StatusBadge status={p.status} />}
              <Text size="sm" c="dimmed">{p.salesCount} sold · rating {(p.ratingAvg / 100).toFixed(1)} ({p.ratingCount})</Text>
              {p.externalUrl && <Anchor size="sm" href={p.externalUrl} target="_blank">Imported from website <IconExternalLink size={12} /></Anchor>}
            </Group>
          ) : undefined
        }
        actions={
          <>
            {p && can('products', 'create') && (
              <Button variant="default" leftSection={<IconCopy size={16} />} onClick={async () => {
                try {
                  const d = await api.post<{ id: number }>(`/products/${p.id}/duplicate`);
                  ok('Copied as a draft');
                  navigate(`/products/${d.id}`);
                } catch (e) { fail(e); }
              }}>Duplicate</Button>
            )}
            {p && can('products', 'delete') && !p.deletedAt && (
              <Button variant="default" color="red" leftSection={<IconTrash size={16} />} onClick={() => confirm({ title: 'Move to trash?', message: 'The product is hidden from the app immediately. You can restore it from Trash.', danger: true, confirmLabel: 'Move to trash', onConfirm: async () => { await api.del(`/products/${p.id}`); ok('Moved to trash'); qc.invalidateQueries({ queryKey: ['products'] }); navigate('/products'); } })}>Trash</Button>
            )}
            {p?.deletedAt && can('products', 'delete') && (
              <>
                <Button variant="default" leftSection={<IconRestore size={16} />} onClick={async () => { await api.post(`/products/${p.id}/restore`); ok('Restored'); product.refetch(); }}>Restore</Button>
                <Button color="red" onClick={() => confirm({ title: 'Delete permanently?', message: 'This cannot be undone. Past orders keep their own copy of the product name and price.', danger: true, confirmLabel: 'Delete forever', onConfirm: async () => { await api.del(`/products/${p.id}/permanent`); ok('Deleted'); qc.invalidateQueries({ queryKey: ['products'] }); navigate('/products'); } })}>Delete forever</Button>
              </>
            )}
            {canEdit && <Button type="submit" loading={saving}>{isNew ? 'Create product' : 'Save'}</Button>}
          </>
        }
      />
      <Grid gap="lg">
        <Grid.Col span={{ base: 12, lg: 8 }}>
          <Stack>
            <Section title="Details">
              <Stack>
                <TextInput label="Name" required {...form.getInputProps('name')} />
                <TextInput label="URL name (slug)" description="Used in links. Leave empty to create it from the name." {...form.getInputProps('slug')} />
                <Textarea label="Short description" description="Shown under the name in product cards" autosize minRows={2} maxLength={2000} {...form.getInputProps('shortDescription')} />
                <Textarea label="Description" description="Shown on the product page" autosize minRows={4} maxLength={20000} {...form.getInputProps('description')} />
                <SimpleGrid cols={{ base: 1, sm: 2 }}>
                  <TextInput label="Weight / size" placeholder="e.g. approx. 1 kg, 30 pieces" {...form.getInputProps('weightText')} />
                  <TextInput label="Packaging" placeholder="e.g. 4 kg carton" {...form.getInputProps('packagingText')} />
                </SimpleGrid>
                <TagsInput label="Search tags" description="Extra words customers might search for (press Enter after each)" {...form.getInputProps('tags')} />
              </Stack>
            </Section>

            <Section title="Images" description="Drag to reorder. The first image is the main one." actions={<Button variant="light" size="xs" leftSection={<IconPhotoPlus size={14} />} onClick={() => setPickerOpen(true)}>Add images</Button>}>
              {v.images.length === 0 ? (
                <Text size="sm" c="dimmed">No images yet. The app shows a neutral placeholder.</Text>
              ) : (
                <DndContext collisionDetection={closestCenter} onDragEnd={onDragEnd}>
                  <SortableContext items={v.images.map((i) => i.mediaId)} strategy={rectSortingStrategy}>
                    <SimpleGrid cols={{ base: 3, sm: 5 }}>
                      {v.images.map((img, i) => (
                        <SortableImage key={img.mediaId} img={img} first={i === 0} onRemove={() => form.setFieldValue('images', v.images.filter((x) => x.mediaId !== img.mediaId))} />
                      ))}
                    </SimpleGrid>
                  </SortableContext>
                </DndContext>
              )}
              <MediaPicker multiple opened={pickerOpen} onClose={() => setPickerOpen(false)} onPick={(items) => form.setFieldValue('images', [...v.images, ...items.filter((m) => !v.images.some((x) => x.mediaId === m.id)).map((m) => ({ mediaId: m.id, thumb: m.urls.thumb, alt: m.altText }))])} />
            </Section>

            <Section
              title="Prices & variants"
              description="Prices are in AED. Use variants for sizes or pack types (e.g. 1 kg, 5 kg box)."
              actions={<Button variant="light" size="xs" leftSection={<IconPlus size={14} />} onClick={() => form.insertListItem('variants', blankVariant(false))}>Add variant</Button>}
            >
              <Radio.Group value={String(v.variants.findIndex((x) => x.isDefault))} onChange={(val) => form.setFieldValue('variants', v.variants.map((x, i) => ({ ...x, isDefault: String(i) === val })))}>
                <Stack>
                  {v.variants.map((variant, i) => (
                    <Card key={variant.id ?? `new-${i}`} withBorder p="md" bg={variant.isActive ? undefined : 'var(--mantine-color-default-hover)'}>
                      <Group justify="space-between" mb="sm">
                        <Group gap="sm">
                          {v.variants.length > 1 && <Radio value={String(i)} label="Default" />}
                          <Switch label="Available" checked={variant.isActive} onChange={(e) => form.setFieldValue(`variants.${i}.isActive`, e.currentTarget.checked)} />
                        </Group>
                        {v.variants.length > 1 && (
                          <Tooltip label="Remove variant (past orders are kept)">
                            <ActionIcon variant="subtle" color="red" aria-label="Remove variant" onClick={() => form.removeListItem('variants', i)}><IconTrash size={16} /></ActionIcon>
                          </Tooltip>
                        )}
                      </Group>
                      <SimpleGrid cols={{ base: 1, sm: 3 }}>
                        {v.variants.length > 1 && <TextInput label="Variant name" placeholder="e.g. 5 kg box" {...form.getInputProps(`variants.${i}.name`)} />}
                        <MoneyInput label="Price" required value={variant.priceMinor} onChange={(m) => form.setFieldValue(`variants.${i}.priceMinor`, m)} error={form.errors[`variants.${i}.priceMinor`]} />
                        <MoneyInput label="Compare-at price" description="Optional ‘was’ price" value={variant.compareAtMinor} onChange={(m) => form.setFieldValue(`variants.${i}.compareAtMinor`, m)} />
                        <MoneyInput label="Sale price" value={variant.salePriceMinor} onChange={(m) => form.setFieldValue(`variants.${i}.salePriceMinor`, m)} error={form.errors[`variants.${i}.salePriceMinor`]} />
                        <DateTimePicker label="Sale starts" clearable placeholder="Immediately" value={variant.saleStartsAt} onChange={(d) => form.setFieldValue(`variants.${i}.saleStartsAt`, d)} />
                        <DateTimePicker label="Sale ends" clearable placeholder="No end" value={variant.saleEndsAt} onChange={(d) => form.setFieldValue(`variants.${i}.saleEndsAt`, d)} />
                        <Select label="Sold by" clearable data={UNITS.map((u) => ({ value: u, label: unitLabel(u) }))} {...form.getInputProps(`variants.${i}.unit`)} />
                        <NumberInput label="Units per item" placeholder="e.g. 5 (kg), 30 (eggs)" min={0} decimalScale={3} value={variant.unitQuantity ?? ''} onChange={(n) => form.setFieldValue(`variants.${i}.unitQuantity`, n === '' ? null : Number(n))} />
                        <TextInput label="SKU" {...form.getInputProps(`variants.${i}.sku`)} />
                        <TextInput label="Barcode" {...form.getInputProps(`variants.${i}.barcode`)} />
                        <NumberInput label="Minimum quantity" min={1} {...form.getInputProps(`variants.${i}.minOrderQty`)} />
                        <NumberInput label="Maximum quantity" min={1} placeholder="No limit" value={variant.maxOrderQty ?? ''} onChange={(n) => form.setFieldValue(`variants.${i}.maxOrderQty`, n === '' ? null : Number(n))} />
                      </SimpleGrid>
                      <Group mt="md" align="flex-end">
                        <Switch label="Track stock" checked={variant.trackStock} onChange={(e) => form.setFieldValue(`variants.${i}.trackStock`, e.currentTarget.checked)} />
                        {variant.trackStock && (variant.id ? (
                          <Text size="sm">In stock: <b>{variant.stockQty ?? 0}</b> · <Anchor size="sm" onClick={() => navigate('/inventory')}>adjust in Inventory</Anchor></Text>
                        ) : (
                          <NumberInput label="Starting stock" min={0} w={140} {...form.getInputProps(`variants.${i}.initialStock`)} />
                        ))}
                        {variant.trackStock && <NumberInput label="Low-stock alert at" min={0} w={150} {...form.getInputProps(`variants.${i}.lowStockThreshold`)} />}
                      </Group>
                      <Accordion variant="contained" mt="md" chevronPosition="left">
                        <Accordion.Item value="adv">
                          <Accordion.Control>
                            <Text size="sm">Wholesale, quantity & country pricing {variant.groupPrices.length + variant.tierPrices.length + variant.countryPrices.length > 0 && <Badge size="xs" ml={4}>{variant.groupPrices.length + variant.tierPrices.length + variant.countryPrices.length}</Badge>}</Text>
                          </Accordion.Control>
                          <Accordion.Panel>
                            <Stack>
                              <div>
                                <Text size="sm" fw={600}>Customer group prices</Text>
                                <Text size="xs" c="dimmed" mb={6}>A fixed price for customers in a group (e.g. Wholesale). The lowest applicable price always wins.</Text>
                                <SimpleGrid cols={{ base: 1, sm: 3 }}>
                                  {(groups.data ?? []).map((g) => {
                                    const gi = variant.groupPrices.findIndex((x) => x.groupId === g.id);
                                    return (
                                      <MoneyInput key={g.id} label={g.name} placeholder="Regular price" value={gi >= 0 ? variant.groupPrices[gi].priceMinor : null} onChange={(m) => {
                                        const list = variant.groupPrices.filter((x) => x.groupId !== g.id);
                                        form.setFieldValue(`variants.${i}.groupPrices`, m == null ? list : [...list, { groupId: g.id, priceMinor: m }]);
                                      }} />
                                    );
                                  })}
                                </SimpleGrid>
                              </div>
                              <div>
                                <Group justify="space-between">
                                  <div>
                                    <Text size="sm" fw={600}>Quantity (tier) prices</Text>
                                    <Text size="xs" c="dimmed">Price per item when buying at least this many.</Text>
                                  </div>
                                  <Button size="xs" variant="subtle" leftSection={<IconPlus size={14} />} onClick={() => form.insertListItem(`variants.${i}.tierPrices`, { groupId: null, minQty: 10, priceMinor: null })}>Add tier</Button>
                                </Group>
                                {variant.tierPrices.map((t, ti) => (
                                  <Group key={ti} align="flex-end" mt={6}>
                                    <NumberInput label="From quantity" min={2} w={130} {...form.getInputProps(`variants.${i}.tierPrices.${ti}.minQty`)} />
                                    <MoneyInput label="Price each" w={160} value={t.priceMinor} onChange={(m) => form.setFieldValue(`variants.${i}.tierPrices.${ti}.priceMinor`, m)} />
                                    <Select label="For" w={170} data={[{ value: '', label: 'Everyone' }, ...(groups.data ?? []).map((g) => ({ value: String(g.id), label: g.name }))]} value={t.groupId ? String(t.groupId) : ''} onChange={(val) => form.setFieldValue(`variants.${i}.tierPrices.${ti}.groupId`, val ? Number(val) : null)} />
                                    <ActionIcon variant="subtle" color="red" mb={4} aria-label="Remove tier" onClick={() => form.removeListItem(`variants.${i}.tierPrices`, ti)}><IconTrash size={16} /></ActionIcon>
                                  </Group>
                                ))}
                              </div>
                              <div>
                                <Text size="sm" fw={600}>Country prices</Text>
                                {localCountries.length === 0 ? (
                                  <Text size="xs" c="dimmed">All countries use AED prices. To set local-currency prices, switch a country to “local currency” in Countries & delivery.</Text>
                                ) : (
                                  <SimpleGrid cols={{ base: 1, sm: 3 }} mt={6}>
                                    {localCountries.map((c) => {
                                      const cp = variant.countryPrices.find((x) => x.countryCode === c.code);
                                      return (
                                        <MoneyInput key={c.code} currency={c.localCurrency} label={c.name} placeholder="Uses approved rate" value={cp?.priceMinor ?? null} onChange={(m) => {
                                          const list = variant.countryPrices.filter((x) => x.countryCode !== c.code);
                                          form.setFieldValue(`variants.${i}.countryPrices`, m == null ? list : [...list, { countryCode: c.code, priceMinor: m }]);
                                        }} />
                                      );
                                    })}
                                  </SimpleGrid>
                                )}
                              </div>
                              {variant.id && (
                                <div>
                                  <Group gap={6}><IconClockDollar size={16} /><Text size="sm" fw={600}>Scheduled price changes</Text></Group>
                                  <Text size="xs" c="dimmed" mb={6}>The base price changes automatically at the chosen time (Dubai time shown in your browser’s timezone).</Text>
                                  {(variant.priceSchedules ?? []).map((s) => (
                                    <Group key={s.id} gap="xs">
                                      <Text size="sm">{formatMoney(s.newPriceMinor)} on {fmtDate(s.effectiveAt)}</Text>
                                      <ActionIcon size="sm" variant="subtle" color="red" aria-label="Cancel scheduled change" onClick={async () => { await api.del(`/price-schedules/${s.id}`); product.refetch(); }}><IconX size={14} /></ActionIcon>
                                    </Group>
                                  ))}
                                  <ScheduleRow variantId={variant.id} onDone={() => product.refetch()} />
                                </div>
                              )}
                            </Stack>
                          </Accordion.Panel>
                        </Accordion.Item>
                      </Accordion>
                    </Card>
                  ))}
                </Stack>
              </Radio.Group>
            </Section>
          </Stack>
        </Grid.Col>

        <Grid.Col span={{ base: 12, lg: 4 }}>
          <Stack>
            <Section title="Visibility">
              <Stack>
                <Select label="Status" data={[{ value: 'ACTIVE', label: 'Active: visible in the app' }, { value: 'DRAFT', label: 'Draft: hidden' }, { value: 'ARCHIVED', label: 'Archived: hidden' }]} {...form.getInputProps('status')} allowDeselect={false} />
                <Select
                  label="When out of stock"
                  allowDeselect={false}
                  data={[{ value: 'SHOW_UNAVAILABLE', label: 'Show as out of stock' }, { value: 'HIDE', label: 'Hide from the app' }, { value: 'BACKORDER', label: 'Keep selling (backorder)' }]}
                  {...form.getInputProps('outOfStockBehavior')}
                />
              </Stack>
            </Section>
            <Section title="Organisation">
              <Stack>
                <MultiSelect label="Categories" data={categoryOptions} searchable {...form.getInputProps('categoryIds')} />
                <Select label="Main category" description="Used for related products and reports" clearable data={categoryOptions.filter((c) => v.categoryIds.includes(c.value))} {...form.getInputProps('primaryCategoryId')} />
                <Switch label="Featured" {...form.getInputProps('isFeatured', { type: 'checkbox' })} />
                <Switch label="Best seller" {...form.getInputProps('isBestSeller', { type: 'checkbox' })} />
                <Switch label="New arrival" {...form.getInputProps('isNewArrival', { type: 'checkbox' })} />
              </Stack>
            </Section>
            <Section title="Avocado collection" description="Avocado products appear in the Avocado spotlight and collection.">
              <Stack>
                <Switch label="This is an avocado product" {...form.getInputProps('isAvocado', { type: 'checkbox' })} />
                {v.isAvocado && (
                  <>
                    <TextInput label="Variety" placeholder="e.g. Hass" {...form.getInputProps('variety')} />
                    <TextInput label="Origin" placeholder="e.g. Kenya" {...form.getInputProps('origin')} />
                  </>
                )}
              </Stack>
            </Section>
            <Section title="Related products" description="Shown as ‘You may also like’. If empty, the app picks items from the same category.">
              <MultiSelect data={relatedData} searchable searchValue={relatedSearch} onSearchChange={setRelatedSearch} placeholder="Search products" {...form.getInputProps('relatedIds')} />
            </Section>
            {!canEdit && <Alert color="gray">You can view this product but not change it.</Alert>}
          </Stack>
        </Grid.Col>
      </Grid>
    </form>
  );
}
