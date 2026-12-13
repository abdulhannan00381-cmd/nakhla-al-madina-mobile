import { useState } from 'react';
import { ActionIcon, Badge, Button, Group, Paper, SegmentedControl, Select, Stack, Switch, Table, Text, TextInput, Textarea, Tooltip } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconArrowBackUp, IconSearch } from '@tabler/icons-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { fail, humanize, Loading, ok, PageHeader } from '../components/ui';

interface T { key: string; group: string; description: string | null; value: string; defaultValue: string; englishValue: string; isChanged: boolean }

function TextRow({ t, locale, editable, onSaved }: { t: T; locale: string; editable: boolean; onSaved: () => void }) {
  const [value, setValue] = useState(t.value);
  const dirty = value !== t.value;
  const placeholders = t.defaultValue.match(/\{[a-z_]+\}/g) ?? [];
  return (
    <Table.Tr>
      <Table.Td w="32%" valign="top">
        <Text size="xs" ff="monospace" c="dimmed">{t.key}</Text>
        {locale !== 'en' && <Text size="sm">{t.englishValue}</Text>}
        {t.description && <Text size="xs" c="dimmed">{t.description}</Text>}
        {placeholders.length > 0 && <Text size="xs" c="dimmed">Keep: {placeholders.join(' ')}</Text>}
      </Table.Td>
      <Table.Td>
        <Group align="flex-start" wrap="nowrap">
          <Textarea autosize minRows={1} value={value} onChange={(e) => setValue(e.currentTarget.value)} disabled={!editable} dir={locale === 'ar' ? 'rtl' : 'ltr'} style={{ flex: 1 }} />
          {dirty && <Button size="xs" onClick={async () => { try { await api.put('/texts', { locale, key: t.key, value }); ok('Saved. The app picks this up within a minute.'); onSaved(); } catch (e) { fail(e); } }}>Save</Button>}
          {!dirty && t.isChanged && editable && (
            <Tooltip label={locale === 'en' ? `Reset to “${t.defaultValue}”` : 'Remove translation'}>
              <ActionIcon variant="subtle" aria-label="Reset" onClick={async () => { await api.post('/texts/reset', { locale, key: t.key }); setValue(locale === 'en' ? t.defaultValue : ''); onSaved(); }}><IconArrowBackUp size={16} /></ActionIcon>
            </Tooltip>
          )}
        </Group>
      </Table.Td>
    </Table.Tr>
  );
}

export default function Texts() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [locale, setLocale] = useState('en');
  const [q, setQ] = useState('');
  const [dq] = useDebouncedValue(q, 250);
  const [group, setGroup] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);
  const { data, isLoading } = useQuery({ queryKey: ['texts', locale, dq, group, changed], queryFn: () => api.get<{ groups: string[]; items: T[] }>('/texts', { locale, q: dq, group: group ?? undefined, changed: changed ? 'true' : undefined }) });
  return (
    <>
      <PageHeader title="App texts" description="Every word shown in the app. Edit any text here; the app updates without a new release. Texts in {curly braces} are filled in automatically and must be kept." />
      <Group mb="md">
        <SegmentedControl value={locale} onChange={setLocale} data={[{ value: 'en', label: 'English' }, { value: 'ar', label: 'Arabic (translation)' }]} />
        <TextInput leftSection={<IconSearch size={16} />} placeholder="Search text or key" value={q} onChange={(e) => setQ(e.currentTarget.value)} w={260} />
        <Select placeholder="All screens" clearable value={group} onChange={setGroup} data={(data?.groups ?? []).map((g) => ({ value: g, label: humanize(g) }))} w={180} />
        <Switch label="Changed only" checked={changed} onChange={(e) => setChanged(e.currentTarget.checked)} />
      </Group>
      {locale === 'ar' && <Text size="sm" c="dimmed" mb="sm">Arabic translations are stored now and used when Arabic is enabled in the app (see Store settings → Languages). Empty translations fall back to English.</Text>}
      {isLoading || !data ? <Loading /> : (
        <Paper withBorder>
          <Table verticalSpacing="sm">
            <Table.Tbody>
              {data.items.map((t) => <TextRow key={`${locale}:${t.key}:${t.value}`} t={t} locale={locale} editable={can('content', 'edit')} onSaved={() => qc.invalidateQueries({ queryKey: ['texts'] })} />)}
            </Table.Tbody>
          </Table>
          {data.items.length === 0 && <Stack p="lg"><Text c="dimmed">No texts match.</Text></Stack>}
          <Group p="sm"><Badge variant="light">{data.items.length} texts</Badge></Group>
        </Paper>
      )}
    </>
  );
}
