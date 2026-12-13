import { useState } from 'react';
import { ActionIcon, Badge, Button, Group, Modal, NumberInput, Stack, Switch, Text, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { confirm, DataTable, fail, ok, PageHeader } from '../components/ui';

interface G { id: number; name: string; code: string; discountBps: number; isDefault: boolean; customerCount: number }

export default function Groups() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['customer-groups'], queryFn: () => api.get<G[]>('/customer-groups') });
  const [edit, setEdit] = useState<G | 'new' | null>(null);
  const form = useForm({ initialValues: { name: '', code: '', discount: 0 as number | string, isDefault: false }, validate: { code: (v) => (/^[a-z0-9_]{2,40}$/.test(v) ? null : 'Lowercase letters, numbers and _ only') } });
  const open = (g: G | 'new') => {
    setEdit(g);
    form.setValues(g === 'new' ? { name: '', code: '', discount: 0, isDefault: false } : { name: g.name, code: g.code, discount: g.discountBps / 100, isDefault: g.isDefault });
  };
  return (
    <>
      <PageHeader title="Customer groups" description="Group customers (e.g. Retail and Wholesale) to give them special prices. Set fixed group prices on each product, or a blanket discount here." actions={can('customers', 'create') && <Button leftSection={<IconPlus size={16} />} onClick={() => open('new')}>New group</Button>} />
      <DataTable
        rows={data}
        loading={isLoading}
        columns={[
          { key: 'n', title: 'Group', render: (g) => <Text fw={600} size="sm">{g.name} {g.isDefault && <Badge size="xs" ml={4}>Default for new sign-ups</Badge>}</Text> },
          { key: 'c', title: 'Code', render: (g) => <code>{g.code}</code> },
          { key: 'd', title: 'Blanket discount', render: (g) => (g.discountBps ? `${(g.discountBps / 100).toFixed(2)}%` : '—') },
          { key: 'k', title: 'Customers', align: 'right', render: (g) => g.customerCount },
          { key: 'a', title: '', align: 'right', render: (g) => (
            <Group gap={4} justify="flex-end">
              {can('customers', 'edit') && <ActionIcon variant="subtle" aria-label="Edit" onClick={() => open(g)}><IconPencil size={16} /></ActionIcon>}
              {can('customers', 'delete') && <ActionIcon variant="subtle" color="red" aria-label="Delete" onClick={() => confirm({ title: `Delete ${g.name}?`, message: 'Only empty, non-default groups can be deleted.', danger: true, onConfirm: async () => { await api.del(`/customer-groups/${g.id}`); ok('Deleted'); qc.invalidateQueries({ queryKey: ['customer-groups'] }); } })}><IconTrash size={16} /></ActionIcon>}
            </Group>
          ) },
        ]}
      />
      <Modal opened={!!edit} onClose={() => setEdit(null)} title={edit === 'new' ? 'New group' : 'Edit group'}>
        <form onSubmit={form.onSubmit(async (v) => {
          const body = { name: v.name, code: v.code, discountBps: Math.round(Number(v.discount || 0) * 100), isDefault: v.isDefault };
          try {
            if (edit === 'new') await api.post('/customer-groups', body); else if (edit) await api.put(`/customer-groups/${edit.id}`, body);
            ok('Saved'); setEdit(null); qc.invalidateQueries({ queryKey: ['customer-groups'] });
          } catch (e) { fail(e); }
        })}>
          <Stack>
            <TextInput label="Name" required {...form.getInputProps('name')} />
            <TextInput label="Code" description="Used in notification audiences, e.g. wholesale" required {...form.getInputProps('code')} />
            <NumberInput label="Blanket discount" description="Applied to products that have no group price for this group" suffix="%" min={0} max={90} decimalScale={2} {...form.getInputProps('discount')} />
            <Switch label="Default group for new sign-ups" {...form.getInputProps('isDefault', { type: 'checkbox' })} />
            <Button type="submit">Save</Button>
          </Stack>
        </form>
      </Modal>
    </>
  );
}
