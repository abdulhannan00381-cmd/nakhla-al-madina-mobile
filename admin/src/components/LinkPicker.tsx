import { Group, Select, TextInput } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../api';

export const LINK_TYPES = [
  { value: 'NONE', label: 'No link' },
  { value: 'PRODUCT', label: 'A product' },
  { value: 'CATEGORY', label: 'A category' },
  { value: 'COLLECTION', label: 'A collection' },
  { value: 'URL', label: 'A web page' },
];
export const COLLECTIONS = [
  { value: 'avocado', label: 'Avocado collection' },
  { value: 'on_sale', label: 'On sale' },
  { value: 'featured', label: 'Featured' },
  { value: 'best_seller', label: 'Best sellers' },
  { value: 'new_arrival', label: 'New arrivals' },
];

/** Where a banner or notification opens in the app. Values: product slug, category slug, collection key or https URL. */
export function LinkPicker({ type, value, onChange }: { type: string; value: string | null; onChange: (type: string, value: string | null) => void }) {
  const [search, setSearch] = useState('');
  const products = useQuery({ queryKey: ['products', 'link', search], queryFn: () => api.get<{ items: { slug: string; name: string }[] }>('/products', { q: search, status: 'ACTIVE', pageSize: 30 }), enabled: type === 'PRODUCT' });
  const cats = useQuery({ queryKey: ['categories'], queryFn: () => api.get<{ slug: string; name: string }[]>('/categories'), enabled: type === 'CATEGORY' });
  const productData = (products.data?.items ?? []).map((p) => ({ value: p.slug, label: p.name }));
  if (value && type === 'PRODUCT' && !productData.some((p) => p.value === value)) productData.unshift({ value, label: value });
  return (
    <Group grow align="flex-end">
      <Select label="Opens" allowDeselect={false} data={LINK_TYPES} value={type} onChange={(t) => onChange(t ?? 'NONE', null)} />
      {type === 'PRODUCT' && <Select label="Product" searchable data={productData} searchValue={search} onSearchChange={setSearch} value={value} onChange={(v) => onChange(type, v)} />}
      {type === 'CATEGORY' && <Select label="Category" data={(cats.data ?? []).map((c) => ({ value: c.slug, label: c.name }))} value={value} onChange={(v) => onChange(type, v)} />}
      {type === 'COLLECTION' && <Select label="Collection" data={COLLECTIONS} value={value} onChange={(v) => onChange(type, v)} />}
      {type === 'URL' && <TextInput label="Web address" placeholder="https://" value={value ?? ''} onChange={(e) => onChange(type, e.currentTarget.value)} />}
    </Group>
  );
}
