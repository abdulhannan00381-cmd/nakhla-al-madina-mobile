import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Badge, Button, FileInput, Group, Menu, Modal, NumberInput, Select, Stack, Table, Tabs, Text, TextInput } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconChevronDown, IconDownload, IconFileImport, IconPlus, IconSearch } from '@tabler/icons-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { formatMoney } from '../money';
import { confirm, DataTable, fail, fmtDate, ok, PageHeader, StatusBadge, type Column } from '../components/ui';

export interface ProductRow {
  id: number; name: string; slug: string; status: string; deletedAt: string | null; isAvocado: boolean; isFeatured: boolean; isBestSeller: boolean; isNewArrival: boolean;
  image: string | null; categories: string[]; priceMinor: number | null; salePriceMinor: number | null; sku: string | null; variantCount: number; stock: number | null; lowStock: boolean; salesCount: number; updatedAt: string;
}
interface Category { id: number; name: string; parentId: number | null }
interface ImportResult { dryRun: boolean; total: number; created: number; updated: number; errors: number; results: { row: number; slug: string; action: string; message?: string; changes?: string[] }[] }

function ImportModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const run = async (dryRun: boolean) => {
    if (!file) return;
    setBusy(true);
    try {
      const r = await api.upload<ImportResult>(`/products-import?dryRun=${dryRun}`, [file]);
      if (dryRun) setPreview(r);
      else {
        ok(`Imported: ${r.created} created, ${r.updated} updated`);
        qc.invalidateQueries({ queryKey: ['products'] });
        setPreview(null);
        setFile(null);
        onClose();
      }
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal opened={opened} onClose={onClose} title="Import products from CSV" size="lg">
      <Stack>
        <Text size="sm" c="dimmed">
          Columns: <code>slug, name, status, categories, price, sale_price, sku, barcode, unit, unit_quantity, track_stock, stock, low_stock_threshold, min_qty, max_qty, featured, best_seller, new_arrival, avocado, variety, origin, weight, packaging, tags, short_description</code>. Prices are in AED (e.g. 12.50). Rows with an existing slug update that product. Tip: export first to get a ready-made template.
        </Text>
        <FileInput label="CSV file" accept=".csv,text/csv" value={file} onChange={(f) => { setFile(f); setPreview(null); }} placeholder="Choose file" />
        {preview && (
          <>
            <Alert color={preview.errors ? 'red' : 'avocado'}>
              {preview.total} rows: {preview.created} new, {preview.updated} updates, {preview.errors} errors.
            </Alert>
            <Table.ScrollContainer minWidth={500} mah={280}>
              <Table striped>
                <Table.Tbody>
                  {preview.results.filter((r) => r.action === 'error' || r.changes?.length || r.action === 'create').slice(0, 200).map((r) => (
                    <Table.Tr key={r.row}>
                      <Table.Td>Row {r.row}</Table.Td>
                      <Table.Td>{r.slug}</Table.Td>
                      <Table.Td>
                        <Badge color={r.action === 'error' ? 'red' : r.action === 'create' ? 'blue' : 'avocado'} variant="light">
                          {r.action}
                        </Badge>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs">{r.message ?? r.changes?.join('; ')}</Text>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          </>
        )}
        <Group justify="flex-end">
          <Button variant="default" disabled={!file} loading={busy && !preview} onClick={() => run(true)}>
            Check file
          </Button>
          <Button disabled={!preview || preview.errors > 0} loading={busy && !!preview} onClick={() => run(false)}>
            Import {preview ? preview.created + preview.updated : ''} products
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

export default function Products() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const qc = useQueryClient();
  const [tab, setTab] = useState<string>('all');
  const [q, setQ] = useState('');
  const [dq] = useDebouncedValue(q, 250);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [filter, setFilter] = useState<string | null>(null);
  const [sort, setSort] = useState('-updated');
  const [page, setPage] = useState(1);
  const [sel, setSel] = useState<(string | number)[]>([]);
  const [importOpen, setImportOpen] = useState(false);
  const [priceModal, setPriceModal] = useState(false);
  const [percent, setPercent] = useState<number | string>(10);

  const params = {
    q: dq, status: tab, categoryId: categoryId ?? undefined, sort, page, pageSize: 25,
    avocado: filter === 'avocado' ? 'true' : undefined,
    stock: filter && ['low', 'out', 'tracked'].includes(filter) ? filter : undefined,
    flag: filter && ['featured', 'best_seller', 'new_arrival', 'on_sale'].includes(filter) ? filter : undefined,
  };
  const { data, isLoading } = useQuery({ queryKey: ['products', params], queryFn: () => api.get<{ total: number; items: ProductRow[] }>('/products', params) });
  const cats = useQuery({ queryKey: ['categories'], queryFn: () => api.get<Category[]>('/categories') });

  const bulk = async (action: string, extra: object = {}) => {
    try {
      await api.post('/products/bulk', { ids: sel, action, ...extra });
      ok('Done');
      setSel([]);
      qc.invalidateQueries({ queryKey: ['products'] });
    } catch (e) {
      fail(e);
    }
  };

  const columns: Column<ProductRow>[] = [
    {
      key: 'name', title: 'Product', render: (p) => (
        <Group gap="sm" wrap="nowrap">
          {p.image ? <img className="nk-thumb" src={p.image} alt="" /> : <div className="nk-thumb" />}
          <div>
            <Text fw={600} size="sm">
              {p.name}
            </Text>
            <Group gap={4}>
              {p.isAvocado && <Badge size="xs" variant="light">Avocado</Badge>}
              {p.isFeatured && <Badge size="xs" variant="light" color="mango">Featured</Badge>}
              {p.isBestSeller && <Badge size="xs" variant="light" color="grape">Best seller</Badge>}
              {p.isNewArrival && <Badge size="xs" variant="light" color="blue">New</Badge>}
              {p.variantCount > 1 && <Text size="xs" c="dimmed">{p.variantCount} variants</Text>}
            </Group>
          </div>
        </Group>
      ),
    },
    { key: 'status', title: 'Status', render: (p) => (p.deletedAt ? <Badge color="red" variant="light">In trash</Badge> : <StatusBadge status={p.status} />) },
    { key: 'cat', title: 'Categories', render: (p) => <Text size="sm">{p.categories.join(', ') || '—'}</Text> },
    {
      key: 'price', title: 'Price', align: 'right', render: (p) =>
        p.salePriceMinor != null ? (
          <Stack gap={0} align="flex-end">
            <Text size="sm" fw={600} c="red">{formatMoney(p.salePriceMinor)}</Text>
            <Text size="xs" td="line-through" c="dimmed">{formatMoney(p.priceMinor)}</Text>
          </Stack>
        ) : (
          <Text size="sm" fw={600}>{formatMoney(p.priceMinor)}</Text>
        ),
    },
    { key: 'stock', title: 'Stock', align: 'right', render: (p) => (p.stock == null ? <Text size="sm" c="dimmed">Not tracked</Text> : <Badge variant="light" color={p.stock <= 0 ? 'red' : p.lowStock ? 'orange' : 'avocado'}>{p.stock}</Badge>) },
    { key: 'sales', title: 'Sold', align: 'right', render: (p) => p.salesCount },
    { key: 'updated', title: 'Updated', render: (p) => <Text size="xs" c="dimmed">{fmtDate(p.updatedAt)}</Text> },
  ];

  return (
    <>
      <PageHeader
        title="Products"
        description="Everything customers can buy in the app. Changes appear in the app right away."
        actions={
          <>
            {can('products', 'export') && (
              <Menu>
                <Menu.Target>
                  <Button variant="default" leftSection={<IconDownload size={16} />}>Export</Button>
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Item onClick={() => api.download('/products-export', { ...params, page: undefined, format: 'csv' }, 'products.csv').catch(fail)}>CSV</Menu.Item>
                  <Menu.Item onClick={() => api.download('/products-export', { ...params, page: undefined, format: 'xlsx' }, 'products.xlsx').catch(fail)}>Excel</Menu.Item>
                </Menu.Dropdown>
              </Menu>
            )}
            {can('products', 'create') && (
              <>
                <Button variant="default" leftSection={<IconFileImport size={16} />} onClick={() => setImportOpen(true)}>Import</Button>
                <Button leftSection={<IconPlus size={16} />} onClick={() => navigate('/products/new')}>New product</Button>
              </>
            )}
          </>
        }
      />
      <Tabs value={tab} onChange={(v) => { setTab(v ?? 'all'); setPage(1); setSel([]); }} mb="md">
        <Tabs.List>
          <Tabs.Tab value="all">All</Tabs.Tab>
          <Tabs.Tab value="ACTIVE">Active</Tabs.Tab>
          <Tabs.Tab value="DRAFT">Draft</Tabs.Tab>
          <Tabs.Tab value="ARCHIVED">Archived</Tabs.Tab>
          <Tabs.Tab value="trash">Trash</Tabs.Tab>
        </Tabs.List>
      </Tabs>
      <Group mb="md" gap="sm">
        <TextInput leftSection={<IconSearch size={16} />} placeholder="Search name, SKU or barcode" value={q} onChange={(e) => { setQ(e.currentTarget.value); setPage(1); }} w={280} />
        <Select placeholder="All categories" clearable data={(cats.data ?? []).map((c) => ({ value: String(c.id), label: c.name }))} value={categoryId} onChange={(v) => { setCategoryId(v); setPage(1); }} w={200} />
        <Select
          placeholder="Any"
          clearable
          w={190}
          value={filter}
          onChange={(v) => { setFilter(v); setPage(1); }}
          data={[
            { value: 'avocado', label: 'Avocado products' }, { value: 'on_sale', label: 'On sale' }, { value: 'featured', label: 'Featured' }, { value: 'best_seller', label: 'Best sellers' },
            { value: 'new_arrival', label: 'New arrivals' }, { value: 'low', label: 'Low stock' }, { value: 'out', label: 'Out of stock' }, { value: 'tracked', label: 'Stock tracked' },
          ]}
        />
        <Select w={190} value={sort} onChange={(v) => setSort(v ?? '-updated')} data={[{ value: '-updated', label: 'Recently updated' }, { value: 'name', label: 'Name A–Z' }, { value: '-name', label: 'Name Z–A' }, { value: 'price', label: 'Price low–high' }, { value: '-price', label: 'Price high–low' }, { value: '-sales', label: 'Best selling' }]} />
      </Group>
      {sel.length > 0 && can('products', 'edit') && (
        <Group mb="sm" gap="xs">
          <Text size="sm" fw={600}>{sel.length} selected</Text>
          {tab === 'trash' ? (
            <Button size="xs" variant="light" onClick={() => bulk('restore')}>Restore</Button>
          ) : (
            <>
              <Button size="xs" variant="light" onClick={() => bulk('activate')}>Activate</Button>
              <Button size="xs" variant="light" onClick={() => bulk('draft')}>Set draft</Button>
              <Menu>
                <Menu.Target>
                  <Button size="xs" variant="light" rightSection={<IconChevronDown size={14} />}>More</Button>
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Item onClick={() => bulk('feature')}>Mark featured</Menu.Item>
                  <Menu.Item onClick={() => bulk('unfeature')}>Remove featured</Menu.Item>
                  <Menu.Item onClick={() => bulk('best_seller')}>Mark best seller</Menu.Item>
                  <Menu.Item onClick={() => bulk('unbest_seller')}>Remove best seller</Menu.Item>
                  <Menu.Item onClick={() => bulk('new_arrival')}>Mark new arrival</Menu.Item>
                  <Menu.Item onClick={() => bulk('unnew_arrival')}>Remove new arrival</Menu.Item>
                  <Menu.Divider />
                  {(cats.data ?? []).map((c) => (
                    <Menu.Item key={c.id} onClick={() => bulk('add_category', { categoryId: c.id })}>Add to {c.name}</Menu.Item>
                  ))}
                  <Menu.Divider />
                  <Menu.Item onClick={() => setPriceModal(true)}>Change prices by %</Menu.Item>
                  <Menu.Item onClick={() => bulk('archive')}>Archive</Menu.Item>
                  {can('products', 'delete') && <Menu.Item color="red" onClick={() => confirm({ title: 'Move to trash?', message: `${sel.length} products will be hidden from the app. You can restore them from Trash.`, danger: true, confirmLabel: 'Move to trash', onConfirm: () => bulk('trash') })}>Move to trash</Menu.Item>}
                </Menu.Dropdown>
              </Menu>
            </>
          )}
        </Group>
      )}
      <DataTable
        columns={columns}
        rows={data?.items}
        loading={isLoading}
        total={data?.total}
        page={page}
        pageSize={25}
        onPage={setPage}
        selected={sel}
        onSelect={can('products', 'edit') ? setSel : undefined}
        onRowClick={(p) => navigate(`/products/${p.id}`)}
      />
      <ImportModal opened={importOpen} onClose={() => setImportOpen(false)} />
      <Modal opened={priceModal} onClose={() => setPriceModal(false)} title="Change prices by percentage">
        <Stack>
          <Text size="sm" c="dimmed">
            Applies to the base AED price of every variant of the {sel.length} selected products. Use a negative number to lower prices. Results are rounded to the nearest fils.
          </Text>
          <NumberInput label="Percent" suffix="%" min={-90} max={500} value={percent} onChange={setPercent} />
          <Button
            onClick={() =>
              confirm({
                title: 'Change prices?',
                message: `All base prices of ${sel.length} products will change by ${percent}%. This is recorded in the audit log.`,
                onConfirm: async () => {
                  await bulk('price_percent', { percent: Number(percent) });
                  setPriceModal(false);
                },
              })
            }
          >
            Apply
          </Button>
        </Stack>
      </Modal>
    </>
  );
}

