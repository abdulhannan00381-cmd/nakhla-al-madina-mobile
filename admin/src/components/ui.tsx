import { useState, type ReactNode } from 'react';
import { Badge, Box, Button, Center, Checkbox, Group, Loader, NumberInput, Pagination, Paper, ScrollArea, Stack, Table, Text, Title, type ButtonProps, type NumberInputProps } from '@mantine/core';
import { modals } from '@mantine/modals';
import { notifications } from '@mantine/notifications';
import { IconCheck, IconInbox, IconX } from '@tabler/icons-react';
import { errorMessage } from '../api';
import { minorUnitOf, toMajor, toMinor } from '../money';

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <Group justify="space-between" align="flex-end" mb="lg" wrap="wrap" gap="sm">
      <div>
        <Title order={2} fz={26}>
          {title}
        </Title>
        {description && (
          <Text c="dimmed" size="sm" mt={4}>
            {description}
          </Text>
        )}
      </div>
      {actions && <Group gap="xs">{actions}</Group>}
    </Group>
  );
}

export const ok = (message: string) => notifications.show({ color: 'avocado', icon: <IconCheck size={18} />, message });
export const fail = (e: unknown) => notifications.show({ color: 'red', icon: <IconX size={18} />, title: 'Not saved', message: errorMessage(e) });

export function confirm(opts: { title: string; message: ReactNode; confirmLabel?: string; danger?: boolean; onConfirm: () => unknown }) {
  modals.openConfirmModal({
    title: opts.title,
    children: <Text size="sm">{opts.message}</Text>,
    labels: { confirm: opts.confirmLabel ?? 'Confirm', cancel: 'Cancel' },
    confirmProps: { color: opts.danger ? 'red' : undefined },
    onConfirm: async () => {
      try {
        await opts.onConfirm();
      } catch (e) {
        fail(e);
      }
    },
  });
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <Center py={48}>
      <Stack align="center" gap={6}>
        <IconInbox size={36} stroke={1.4} color="var(--mantine-color-dimmed)" />
        <Text fw={600}>{title}</Text>
        {hint && (
          <Text size="sm" c="dimmed" ta="center" maw={420}>
            {hint}
          </Text>
        )}
        {action}
      </Stack>
    </Center>
  );
}

export function Loading() {
  return (
    <Center py={60}>
      <Loader />
    </Center>
  );
}

export interface Column<T> {
  key: string;
  title: ReactNode;
  render: (row: T) => ReactNode;
  width?: number | string;
  align?: 'left' | 'right' | 'center';
}

export function DataTable<T extends object>(props: {
  columns: Column<T>[];
  rows: T[] | undefined;
  loading?: boolean;
  total?: number;
  page?: number;
  pageSize?: number;
  onPage?: (p: number) => void;
  onRowClick?: (row: T) => void;
  rowKey?: (row: T) => string | number;
  selected?: (string | number)[];
  onSelect?: (keys: (string | number)[]) => void;
  empty?: ReactNode;
}) {
  const { columns, rows, loading, total = 0, page = 1, pageSize = 25, onPage, onRowClick, selected, onSelect } = props;
  const keyOf = props.rowKey ?? ((r: T) => (r as { id?: string | number }).id as string | number);
  const allKeys = (rows ?? []).map(keyOf);
  const allOn = !!selected && allKeys.length > 0 && allKeys.every((k) => selected.includes(k));
  if (loading && !rows) return <Loading />;
  return (
    <Paper withBorder>
      <ScrollArea>
        <Table verticalSpacing="sm" highlightOnHover={!!onRowClick} miw={700}>
          <Table.Thead>
            <Table.Tr>
              {onSelect && (
                <Table.Th w={40}>
                  <Checkbox aria-label="Select all" checked={allOn} indeterminate={!allOn && !!selected?.length} onChange={() => onSelect(allOn ? [] : allKeys)} />
                </Table.Th>
              )}
              {columns.map((c) => (
                <Table.Th key={c.key} w={c.width} ta={c.align}>
                  {c.title}
                </Table.Th>
              ))}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {(rows ?? []).map((r) => {
              const k = keyOf(r);
              return (
                <Table.Tr key={k} className={onRowClick ? 'nk-clickable' : undefined} onClick={onRowClick ? () => onRowClick(r) : undefined}>
                  {onSelect && (
                    <Table.Td onClick={(e) => e.stopPropagation()}>
                      <Checkbox aria-label="Select row" checked={!!selected?.includes(k)} onChange={() => onSelect(selected?.includes(k) ? selected.filter((x) => x !== k) : [...(selected ?? []), k])} />
                    </Table.Td>
                  )}
                  {columns.map((c) => (
                    <Table.Td key={c.key} ta={c.align}>
                      {c.render(r)}
                    </Table.Td>
                  ))}
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
      </ScrollArea>
      {rows && rows.length === 0 && (props.empty ?? <EmptyState title="Nothing here yet" />)}
      {onPage && total > pageSize && (
        <Group justify="space-between" p="sm">
          <Text size="sm" c="dimmed">
            {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}
          </Text>
          <Pagination size="sm" total={Math.ceil(total / pageSize)} value={page} onChange={onPage} />
        </Group>
      )}
    </Paper>
  );
}

/** Number input that edits an integer minor-unit amount in major units (e.g. 12.50 AED ⇄ 1250). */
export function MoneyInput({ value, onChange, currency = 'AED', ...rest }: Omit<NumberInputProps, 'value' | 'onChange'> & { value: number | null | undefined; onChange: (minor: number | null) => void; currency?: string }) {
  return (
    <NumberInput
      {...rest}
      value={toMajor(value, currency)}
      onChange={(v) => onChange(toMinor(v, currency))}
      decimalScale={minorUnitOf(currency)}
      fixedDecimalScale
      min={0}
      thousandSeparator=","
      leftSection={<Text size="xs" c="dimmed">{currency}</Text>}
      leftSectionWidth={44}
    />
  );
}

const STATUS_COLORS: Record<string, string> = {
  RECEIVED: 'blue', CONFIRMED: 'cyan', PROCESSING: 'indigo', PACKED: 'violet', SHIPPED: 'grape', OUT_FOR_DELIVERY: 'orange', DELIVERED: 'avocado', CANCELLED: 'red',
  PENDING: 'yellow', AUTHORIZED: 'cyan', PAID: 'avocado', FAILED: 'red', REFUNDED: 'gray', PARTIALLY_REFUNDED: 'orange',
  ACTIVE: 'avocado', DRAFT: 'gray', ARCHIVED: 'dark', PUBLISHED: 'avocado', APPROVED: 'avocado', REJECTED: 'red', SCHEDULED: 'blue', SENT: 'avocado', SENDING: 'cyan',
};
export const humanize = (s: string) => s.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
export function StatusBadge({ status }: { status: string }) {
  return (
    <Badge variant="light" color={STATUS_COLORS[status] ?? 'gray'} radius="sm">
      {humanize(status)}
    </Badge>
  );
}

export const fmtDate = (d: string | Date | null | undefined, withTime = true) =>
  d ? new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}) }) : '—';

/** Small wrapper for an async button that shows a spinner and reports errors. */
export function AsyncButton({ onClick, children, ...rest }: ButtonProps & { onClick: () => Promise<unknown>; children?: ReactNode; type?: 'button' | 'submit' }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      {...rest}
      loading={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await onClick();
        } catch (e) {
          fail(e);
        } finally {
          setBusy(false);
        }
      }}
    >
      {children}
    </Button>
  );
}

export function Section({ title, description, children, actions }: { title: string; description?: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <Paper withBorder p="lg">
      <Group justify="space-between" mb="md" align="flex-start">
        <Box>
          <Text fw={700}>{title}</Text>
          {description && (
            <Text size="sm" c="dimmed">
              {description}
            </Text>
          )}
        </Box>
        {actions}
      </Group>
      {children}
    </Paper>
  );
}
