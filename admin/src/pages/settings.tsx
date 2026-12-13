import { useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, ColorSwatch, Group, MultiSelect, NumberInput, Radio, Select, SimpleGrid, Stack, Switch, Tabs, Text, TextInput, Textarea, CopyButton, Code } from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconCheck, IconX } from '@tabler/icons-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { AsyncButton, Loading, ok, PageHeader } from '../components/ui';
import { ImageField } from '../components/MediaPicker';
import { LinkPicker } from '../components/LinkPicker';

type Json = Record<string, any>;
interface AllSettings { brand: Json; contact: Json; social: Json; push_client: Json; store: Json; payments: Json; accents: Record<string, { light: string; dark: string; label: string }>; integrations: { email: boolean; push: boolean; tap: boolean; tapWebhookUrl: string; publicBaseUrl: string } }

function useSection<T extends Json>(initial: T | undefined) {
  const [v, setV] = useState<T | undefined>(initial);
  useEffect(() => setV(initial), [initial]);
  const set = (patch: Partial<T>) => setV((x) => ({ ...(x as T), ...patch }));
  return [v, set] as const;
}
const nul = (s: string) => (s.trim() ? s.trim() : null);

function Status({ okay, label }: { okay: boolean; label: string }) {
  return <Group gap={6}>{okay ? <IconCheck size={16} color="var(--mantine-color-avocado-7)" /> : <IconX size={16} color="var(--mantine-color-red-7)" />}<Text size="sm">{label}: {okay ? 'configured' : 'not configured'}</Text></Group>;
}

export default function Settings() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const editable = can('settings', 'edit');
  const { data } = useQuery({ queryKey: ['settings'], queryFn: () => api.get<AllSettings>('/settings') });
  const countries = useQuery({ queryKey: ['countries'], queryFn: () => api.get<{ code: string; name: string; isEnabled: boolean }[]>('/countries') });
  const [brand, setBrand] = useSection(data?.brand);
  const [contact, setContact] = useSection(data?.contact);
  const [social, setSocial] = useSection(data?.social);
  const [store, setStore] = useSection(data?.store);
  const [payments, setPayments] = useSection(data?.payments);
  const [push, setPush] = useSection(data?.push_client);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const logo = useQuery({ queryKey: ['media', brand?.logoMediaId], queryFn: () => api.get<{ urls: { card: string } }>(`/media/${brand!.logoMediaId}`), enabled: !!brand?.logoMediaId });
  if (!data || !brand || !contact || !social || !store || !payments || !push) return <Loading />;
  const save = async (key: string, body: Json) => { await api.put(`/settings/${key}`, body); ok('Saved. The app picks this up on next open.'); qc.invalidateQueries({ queryKey: ['settings'] }); };
  const fbFields = ['apiKey', 'appId', 'messagingSenderId', 'projectId'];

  return (
    <>
      <PageHeader title="Store settings" description="Brand, contact details, payments and notifications. Everything here is read by the app at start-up — no app update needed." />
      <Tabs defaultValue="brand" keepMounted={false}>
        <Tabs.List mb="lg">
          <Tabs.Tab value="brand">Brand</Tabs.Tab>
          <Tabs.Tab value="contact">Contact & social</Tabs.Tab>
          <Tabs.Tab value="store">Store</Tabs.Tab>
          <Tabs.Tab value="payments">Payments</Tabs.Tab>
          <Tabs.Tab value="push">Push notifications</Tabs.Tab>
          <Tabs.Tab value="integrations">Integrations</Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="brand">
          <Card maw={760}><Stack>
            <TextInput label="App name" value={brand.appName} onChange={(e) => setBrand({ appName: e.currentTarget.value })} disabled={!editable} />
            <ImageField label="Logo" description="Square PNG or WebP with a transparent background works best" url={logoUrl ?? logo.data?.urls.card ?? null} onChange={(m) => { setBrand({ logoMediaId: m?.id ?? null }); setLogoUrl(m?.urls.card ?? null); }} />
            <Radio.Group label="Accent colour" description="Only these colours are offered because they keep text readable (WCAG AA) in light and dark mode." value={brand.accent} onChange={(v) => setBrand({ accent: v })}>
              <Group mt="xs">
                {Object.entries(data.accents).map(([k, a]) => (
                  <Radio key={k} value={k} disabled={!editable} label={<Group gap={6}><ColorSwatch color={a.light} size={20} /><ColorSwatch color={a.dark} size={20} /><Text size="sm">{a.label}</Text></Group>} />
                ))}
              </Group>
            </Radio.Group>
            <Switch label="Show an announcement bar at the top of the home screen" checked={brand.announcement.enabled} onChange={(e) => setBrand({ announcement: { ...brand.announcement, enabled: e.currentTarget.checked } })} disabled={!editable} />
            {brand.announcement.enabled && (
              <>
                <TextInput label="Announcement" maxLength={200} value={brand.announcement.text} onChange={(e) => setBrand({ announcement: { ...brand.announcement, text: e.currentTarget.value } })} />
                <LinkPicker type={brand.announcement.linkType} value={brand.announcement.linkValue} onChange={(t, v) => setBrand({ announcement: { ...brand.announcement, linkType: t, linkValue: v } })} />
              </>
            )}
            {editable && <Group><AsyncButton onClick={() => save('brand', brand)}>Save brand</AsyncButton></Group>}
          </Stack></Card>
        </Tabs.Panel>

        <Tabs.Panel value="contact">
          <SimpleGrid cols={{ base: 1, lg: 2 }}>
            <Card><Stack>
              <Text fw={700}>Contact details (shown in the app and on invoices)</Text>
              <TextInput label="Company name" value={contact.companyName} onChange={(e) => setContact({ companyName: e.currentTarget.value })} />
              <TextInput label="Email" value={contact.email} onChange={(e) => setContact({ email: e.currentTarget.value })} />
              <TextInput label="Phone" value={contact.phone} onChange={(e) => setContact({ phone: e.currentTarget.value })} />
              <TextInput label="WhatsApp number" description="International format, e.g. +9715XXXXXXXX. Leave empty to hide the WhatsApp button." value={contact.whatsapp ?? ''} onChange={(e) => setContact({ whatsapp: nul(e.currentTarget.value) })} />
              <Textarea label="Address" value={contact.address} onChange={(e) => setContact({ address: e.currentTarget.value })} />
              <TextInput label="Opening hours" value={contact.hours} onChange={(e) => setContact({ hours: e.currentTarget.value })} />
              <TextInput label="Map link" placeholder="https://maps.app.goo.gl/…" value={contact.mapUrl ?? ''} onChange={(e) => setContact({ mapUrl: nul(e.currentTarget.value) })} />
              {editable && <Group><AsyncButton onClick={() => save('contact', contact)}>Save contact</AsyncButton></Group>}
            </Stack></Card>
            <Card><Stack>
              <Text fw={700}>Social links</Text>
              {['facebook', 'instagram', 'linkedin', 'youtube', 'tiktok', 'x'].map((k) => (
                <TextInput key={k} label={k === 'x' ? 'X (Twitter)' : k[0].toUpperCase() + k.slice(1)} placeholder="https://" value={social[k] ?? ''} onChange={(e) => setSocial({ [k]: nul(e.currentTarget.value) })} />
              ))}
              {editable && <Group><AsyncButton onClick={() => save('social', social)}>Save social links</AsyncButton></Group>}
            </Stack></Card>
          </SimpleGrid>
        </Tabs.Panel>

        <Tabs.Panel value="store">
          <Card maw={760}><Stack>
            <Select label="Default country" description="Used before the customer picks a country" data={(countries.data ?? []).filter((c) => c.isEnabled).map((c) => ({ value: c.code, label: c.name }))} value={store.defaultCountry} onChange={(v) => v && setStore({ defaultCountry: v })} />
            <MultiSelect label="App languages" description="Arabic needs complete translations in App texts before you enable it" data={[{ value: 'en', label: 'English' }, { value: 'ar', label: 'Arabic' }]} value={store.supportedLocales} onChange={(v) => v.length && setStore({ supportedLocales: v })} />
            <TextInput label="New order alert email" placeholder="Leave empty for no emails" value={store.orderAlertEmail ?? ''} onChange={(e) => setStore({ orderAlertEmail: nul(e.currentTarget.value) })} />
            <TextInput label="Low stock alert email" value={store.lowStockAlertEmail ?? ''} onChange={(e) => setStore({ lowStockAlertEmail: nul(e.currentTarget.value) })} />
            <Switch label="Remind customers about items left in their cart" checked={store.abandonedCartEnabled} onChange={(e) => setStore({ abandonedCartEnabled: e.currentTarget.checked })} />
            {store.abandonedCartEnabled && <NumberInput label="Send the reminder after (hours)" min={1} max={168} value={store.abandonedCartHours} onChange={(v) => setStore({ abandonedCartHours: Number(v) || 6 })} w={240} />}
            <Switch label="Reviews need approval before they are shown" checked={store.reviewsRequireApproval} onChange={(e) => setStore({ reviewsRequireApproval: e.currentTarget.checked })} />
            <TextInput label="Tax registration number (TRN)" description="Printed on invoices. Leave empty if not VAT-registered." value={store.taxRegistrationNumber ?? ''} onChange={(e) => setStore({ taxRegistrationNumber: nul(e.currentTarget.value) })} />
            <Textarea label="Invoice footer" maxLength={300} value={store.invoiceFooter} onChange={(e) => setStore({ invoiceFooter: e.currentTarget.value })} />
            {editable && <Group><AsyncButton onClick={() => save('store', store)}>Save store settings</AsyncButton></Group>}
          </Stack></Card>
        </Tabs.Panel>

        <Tabs.Panel value="payments">
          <Card maw={760}><Stack>
            <Text size="sm">Cash on delivery is switched on or off per country under <b>Countries & delivery</b>. Card payments use Tap Payments.</Text>
            <Select label="Card payments" allowDeselect={false} data={[{ value: 'tap', label: 'Tap Payments' }, { value: 'none', label: 'Off (cash on delivery only)' }]} value={payments.cardProvider} onChange={(v) => setPayments({ cardProvider: v })} />
            {payments.cardProvider === 'tap' && (
              <>
                <Alert color={data.integrations.tap ? 'avocado' : 'yellow'}>
                  {data.integrations.tap ? 'The Tap secret key is set on the server.' : 'The Tap SECRET key is not set on the server. Card payments stay hidden in the app until TAP_SECRET_KEY is added to the server environment. Never paste a secret key here.'}
                </Alert>
                <TextInput label="Tap publishable key" description="Starts with pk_. This is the only key that belongs here." value={payments.tapPublishableKey ?? ''} onChange={(e) => setPayments({ tapPublishableKey: nul(e.currentTarget.value) })} />
                <TextInput label="Tap merchant ID" value={payments.tapMerchantId ?? ''} onChange={(e) => setPayments({ tapMerchantId: nul(e.currentTarget.value) })} />
                <Switch label="Test mode (sandbox) — no real money is charged" checked={payments.tapSandbox} onChange={(e) => setPayments({ tapSandbox: e.currentTarget.checked })} />
                <Text size="sm">Webhook URL to enter in the Tap dashboard:</Text>
                <Group><Code>{data.integrations.tapWebhookUrl}</Code><CopyButton value={data.integrations.tapWebhookUrl}>{({ copied, copy }) => <Button size="xs" variant="light" onClick={copy}>{copied ? 'Copied' : 'Copy'}</Button>}</CopyButton></Group>
              </>
            )}
            {editable && <Group><AsyncButton onClick={() => save('payments', payments)}>Save payments</AsyncButton></Group>}
          </Stack></Card>
        </Tabs.Panel>

        <Tabs.Panel value="push">
          <Card maw={900}><Stack>
            <Text size="sm">Push notifications use Firebase Cloud Messaging. Sending needs the Firebase service account on the server ({data.integrations.push ? <Badge color="avocado" variant="light">configured</Badge> : <Badge color="red" variant="light">not configured</Badge>}). The app also needs the public Firebase app settings below (from Firebase console → Project settings → Your apps). These are not secret.</Text>
            <SimpleGrid cols={{ base: 1, md: 2 }}>
              {(['android', 'ios'] as const).map((p) => (
                <Stack key={p} gap="xs">
                  <Switch label={p === 'android' ? 'Android app registered' : 'iOS app registered'} checked={!!push[p]} onChange={(e) => setPush({ [p]: e.currentTarget.checked ? { apiKey: '', appId: '', messagingSenderId: '', projectId: '' } : null })} />
                  {push[p] && [...fbFields, p === 'android' ? 'storageBucket' : 'iosBundleId'].map((f) => (
                    <TextInput key={f} label={f} size="xs" value={push[p][f] ?? ''} onChange={(e) => setPush({ [p]: { ...push[p], [f]: e.currentTarget.value } })} />
                  ))}
                </Stack>
              ))}
            </SimpleGrid>
            {editable && <Group><AsyncButton onClick={() => save('push_client', push)}>Save push settings</AsyncButton></Group>}
          </Stack></Card>
        </Tabs.Panel>

        <Tabs.Panel value="integrations">
          <Card maw={760}><Stack>
            <Text size="sm">These are set in the server environment (.env) by whoever hosts the backend. They are shown here only as a status check.</Text>
            <Status okay={data.integrations.email} label="Email sending (SMTP)" />
            <Status okay={data.integrations.push} label="Push sending (Firebase service account)" />
            <Status okay={data.integrations.tap} label="Card payments (Tap secret key)" />
            <Text size="sm">Public address of the API: <Code>{data.integrations.publicBaseUrl}</Code></Text>
          </Stack></Card>
        </Tabs.Panel>
      </Tabs>
    </>
  );
}
