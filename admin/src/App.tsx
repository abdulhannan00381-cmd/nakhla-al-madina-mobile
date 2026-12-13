import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { ActionIcon, AppShell, Avatar, Burger, Group, Image, Kbd, Menu, NavLink as MNavLink, ScrollArea, Text, Tooltip, UnstyledButton, useComputedColorScheme, useMantineColorScheme } from '@mantine/core';
import { useDisclosure, useHotkeys } from '@mantine/hooks';
import { Spotlight, spotlight, type SpotlightActionData } from '@mantine/spotlight';
import {
  IconAdjustments, IconBox, IconBuildingStore, IconCategory, IconChartBar, IconHome, IconLayoutDashboard, IconLogout, IconMoon, IconPackage, IconPhoto,
  IconReceipt, IconSearch, IconSettings, IconShieldLock, IconSun, IconTextSize, IconUser, IconUsers, IconUsersGroup, IconWorld, IconFileText, IconTicket, IconBell,
  IconShoppingCartExclamation, IconHistory, IconDiscount2, IconFlag3, IconPhotoStar, IconStar,
} from '@tabler/icons-react';
import { api } from './api';
import { useAuth, type Action } from './auth';
import { Loading } from './components/ui';
import { LoginPage, ForgotPasswordPage, ResetPasswordPage, SetupPage, ForcePasswordChange } from './pages/auth';

const Dashboard = lazy(() => import('./pages/dashboard'));
const Products = lazy(() => import('./pages/products'));
const ProductEdit = lazy(() => import('./pages/product-edit'));
const Categories = lazy(() => import('./pages/categories'));
const MediaLibrary = lazy(() => import('./pages/media'));
const Inventory = lazy(() => import('./pages/inventory'));
const Orders = lazy(() => import('./pages/orders'));
const OrderDetail = lazy(() => import('./pages/order-detail'));
const Customers = lazy(() => import('./pages/customers'));
const CustomerDetail = lazy(() => import('./pages/customer-detail'));
const Groups = lazy(() => import('./pages/groups'));
const Reviews = lazy(() => import('./pages/reviews'));
const Coupons = lazy(() => import('./pages/coupons'));
const Promotions = lazy(() => import('./pages/promotions'));
const Campaigns = lazy(() => import('./pages/campaigns'));
const Banners = lazy(() => import('./pages/banners'));
const Notifications = lazy(() => import('./pages/notifications'));
const AbandonedCarts = lazy(() => import('./pages/abandoned-carts'));
const HomeBuilder = lazy(() => import('./pages/home-builder'));
const Pages = lazy(() => import('./pages/pages'));
const PageEditor = lazy(() => import('./pages/page-editor'));
const Texts = lazy(() => import('./pages/texts'));
const Settings = lazy(() => import('./pages/settings'));
const Countries = lazy(() => import('./pages/countries'));
const Reports = lazy(() => import('./pages/reports'));
const Team = lazy(() => import('./pages/team'));
const Roles = lazy(() => import('./pages/roles'));
const Audit = lazy(() => import('./pages/audit'));
const Profile = lazy(() => import('./pages/profile'));

interface NavItem { label: string; to: string; icon: typeof IconHome; module: string; action?: Action; superOnly?: boolean }
const NAV: { group: string; items: NavItem[] }[] = [
  { group: 'Overview', items: [{ label: 'Dashboard', to: '/', icon: IconLayoutDashboard, module: 'dashboard' }, { label: 'Reports', to: '/reports', icon: IconChartBar, module: 'reports' }] },
  {
    group: 'Sales',
    items: [
      { label: 'Orders', to: '/orders', icon: IconReceipt, module: 'orders' },
      { label: 'Customers', to: '/customers', icon: IconUsers, module: 'customers' },
      { label: 'Customer groups', to: '/customer-groups', icon: IconUsersGroup, module: 'customers' },
      { label: 'Reviews', to: '/reviews', icon: IconStar, module: 'reviews' },
    ],
  },
  {
    group: 'Catalog',
    items: [
      { label: 'Products', to: '/products', icon: IconPackage, module: 'products' },
      { label: 'Categories', to: '/categories', icon: IconCategory, module: 'categories' },
      { label: 'Inventory', to: '/inventory', icon: IconBox, module: 'inventory' },
      { label: 'Media', to: '/media', icon: IconPhoto, module: 'media' },
    ],
  },
  {
    group: 'Marketing',
    items: [
      { label: 'Coupons', to: '/coupons', icon: IconTicket, module: 'promotions' },
      { label: 'Automatic discounts', to: '/promotions', icon: IconDiscount2, module: 'promotions' },
      { label: 'Campaigns', to: '/campaigns', icon: IconFlag3, module: 'promotions' },
      { label: 'Banners', to: '/banners', icon: IconPhotoStar, module: 'content' },
      { label: 'Push notifications', to: '/notifications', icon: IconBell, module: 'notifications' },
      { label: 'Abandoned carts', to: '/abandoned-carts', icon: IconShoppingCartExclamation, module: 'promotions' },
    ],
  },
  {
    group: 'App content',
    items: [
      { label: 'Home screen', to: '/home-builder', icon: IconHome, module: 'content' },
      { label: 'Pages', to: '/pages', icon: IconFileText, module: 'content' },
      { label: 'App texts', to: '/texts', icon: IconTextSize, module: 'content' },
    ],
  },
  {
    group: 'Settings',
    items: [
      { label: 'Store settings', to: '/settings', icon: IconSettings, module: 'settings' },
      { label: 'Countries & delivery', to: '/countries', icon: IconWorld, module: 'settings' },
      { label: 'Team', to: '/team', icon: IconShieldLock, module: 'users', superOnly: true },
      { label: 'Roles & permissions', to: '/roles', icon: IconAdjustments, module: 'users', superOnly: true },
      { label: 'Audit log', to: '/audit', icon: IconHistory, module: 'audit' },
    ],
  },
];

function Guard({ module, action = 'view', superOnly, children }: { module: string; action?: Action; superOnly?: boolean; children: ReactNode }) {
  const { can, me } = useAuth();
  if (superOnly ? !me?.role.isSuperAdmin : !can(module, action)) {
    return (
      <Text c="dimmed" ta="center" py={80}>
        You don’t have permission to open this page. Ask a Super Admin if you need access.
      </Text>
    );
  }
  return <>{children}</>;
}

function ThemeToggle() {
  const { setColorScheme } = useMantineColorScheme();
  const scheme = useComputedColorScheme('light');
  return (
    <Tooltip label={scheme === 'dark' ? 'Light mode' : 'Dark mode'}>
      <ActionIcon variant="default" size="lg" aria-label="Toggle colour theme" onClick={() => setColorScheme(scheme === 'dark' ? 'light' : 'dark')}>
        {scheme === 'dark' ? <IconSun size={18} /> : <IconMoon size={18} />}
      </ActionIcon>
    </Tooltip>
  );
}

interface SearchResult { products: { id: number; name: string; status: string }[]; orders: { id: number; number: string; contactName: string }[]; customers: { id: number; name: string; email: string }[] }

function GlobalSearch({ items }: { items: NavItem[] }) {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [res, setRes] = useState<SearchResult | null>(null);
  useEffect(() => {
    if (q.trim().length < 2) return setRes(null);
    const t = setTimeout(() => api.get<SearchResult>('/search', { q: q.trim() }).then(setRes).catch(() => setRes(null)), 200);
    return () => clearTimeout(t);
  }, [q]);
  const actions: SpotlightActionData[] = [
    ...(res?.orders ?? []).map((o) => ({ id: `o${o.id}`, label: `Order ${o.number}`, description: o.contactName, group: 'Orders', leftSection: <IconReceipt size={18} />, onClick: () => navigate(`/orders/${o.id}`) })),
    ...(res?.products ?? []).map((p) => ({ id: `p${p.id}`, label: p.name, description: p.status.toLowerCase(), group: 'Products', leftSection: <IconPackage size={18} />, onClick: () => navigate(`/products/${p.id}`) })),
    ...(res?.customers ?? []).map((c) => ({ id: `c${c.id}`, label: c.name, description: c.email, group: 'Customers', leftSection: <IconUser size={18} />, onClick: () => navigate(`/customers/${c.id}`) })),
    ...items.filter((i) => !q || i.label.toLowerCase().includes(q.toLowerCase())).map((i) => ({ id: `n${i.to}`, label: i.label, group: 'Go to', leftSection: <i.icon size={18} />, onClick: () => navigate(i.to) })),
    { id: 'new-product', label: 'New product', group: 'Actions', leftSection: <IconPackage size={18} />, onClick: () => navigate('/products/new') },
  ];
  return (
    <Spotlight
      actions={actions}
      query={q}
      onQueryChange={setQ}
      shortcut={['mod + K', '/']}
      nothingFound="No matches"
      highlightQuery
      scrollable
      maxHeight={480}
      searchProps={{ leftSection: <IconSearch size={18} />, placeholder: 'Search orders, products, customers or pages…' }}
    />
  );
}

function Shell() {
  const { me, can, logout } = useAuth();
  const [opened, { toggle, close }] = useDisclosure();
  const navigate = useNavigate();
  const location = useLocation();
  useEffect(close, [location.pathname, close]);
  const visible = NAV.map((g) => ({ ...g, items: g.items.filter((i) => (i.superOnly ? me?.role.isSuperAdmin : can(i.module, i.action))) })).filter((g) => g.items.length);
  const flat = visible.flatMap((g) => g.items);
  // Keyboard shortcuts: g then letter jumps to a section.
  const [pendingG, setPendingG] = useState(false);
  useHotkeys([
    ['g', () => { setPendingG(true); setTimeout(() => setPendingG(false), 900); }],
    ['o', () => pendingG && can('orders') && navigate('/orders')],
    ['p', () => pendingG && can('products') && navigate('/products')],
    ['c', () => pendingG && can('customers') && navigate('/customers')],
    ['d', () => pendingG && navigate('/')],
    ['n', () => pendingG && can('products', 'create') && navigate('/products/new')],
  ]);
  const initials = me?.name.split(' ').map((s) => s[0]).slice(0, 2).join('').toUpperCase();
  return (
    <AppShell header={{ height: 60 }} navbar={{ width: 250, breakpoint: 'sm', collapsed: { mobile: !opened } }} padding="lg">
      <AppShell.Header>
        <Group h="100%" px="md" justify="space-between" wrap="nowrap">
          <Group gap="sm" wrap="nowrap">
            <Burger opened={opened} onClick={toggle} hiddenFrom="sm" size="sm" aria-label="Menu" />
            <Image src="/admin/logo.webp" alt="" w={34} h={34} fit="contain" />
            <Text fw={700} ff="Poppins" visibleFrom="xs">
              Nakhla Al Madina
            </Text>
          </Group>
          <Group gap="xs" wrap="nowrap">
            <UnstyledButton onClick={() => spotlight.open()} aria-label="Search">
              <Group gap={6} px="sm" py={6} style={{ border: '1px solid var(--mantine-color-default-border)', borderRadius: 8 }}>
                <IconSearch size={16} />
                <Text size="sm" c="dimmed" visibleFrom="md">
                  Search
                </Text>
                <Kbd size="xs" visibleFrom="md">
                  Ctrl K
                </Kbd>
              </Group>
            </UnstyledButton>
            <ThemeToggle />
            <Menu position="bottom-end" width={220}>
              <Menu.Target>
                <UnstyledButton aria-label="Account menu">
                  <Avatar color="avocado" radius="xl">
                    {initials}
                  </Avatar>
                </UnstyledButton>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Label>
                  {me?.name}
                  <br />
                  {me?.role.name}
                </Menu.Label>
                <Menu.Item leftSection={<IconUser size={16} />} onClick={() => navigate('/profile')}>
                  My profile & security
                </Menu.Item>
                <Menu.Item leftSection={<IconBuildingStore size={16} />} component="a" href="/api/docs" target="_blank">
                  API documentation
                </Menu.Item>
                <Menu.Divider />
                <Menu.Item color="red" leftSection={<IconLogout size={16} />} onClick={() => logout()}>
                  Sign out
                </Menu.Item>
              </Menu.Dropdown>
            </Menu>
          </Group>
        </Group>
      </AppShell.Header>
      <AppShell.Navbar>
        <AppShell.Section grow component={ScrollArea} p="xs">
          {visible.map((g) => (
            <div key={g.group}>
              <Text size="xs" fw={700} c="dimmed" tt="uppercase" px="sm" mt="md" mb={4}>
                {g.group}
              </Text>
              {g.items.map((i) => (
                <MNavLink
                  key={i.to}
                  component={NavLink}
                  to={i.to}
                  end={i.to === '/'}
                  label={i.label}
                  leftSection={<i.icon size={18} stroke={1.6} />}
                  active={i.to === '/' ? location.pathname === '/' : location.pathname.startsWith(i.to)}
                  style={{ borderRadius: 8 }}
                />
              ))}
            </div>
          ))}
        </AppShell.Section>
        <AppShell.Section p="sm">
          <Text className="nk-kbd-hint">
            Shortcuts: <Kbd size="xs">g</Kbd> then <Kbd size="xs">o</Kbd> orders · <Kbd size="xs">p</Kbd> products · <Kbd size="xs">n</Kbd> new product
          </Text>
        </AppShell.Section>
      </AppShell.Navbar>
      <AppShell.Main>
        <GlobalSearch items={flat} />
        <Suspense fallback={<Loading />}>
          <Routes>
            <Route path="/" element={<Guard module="dashboard"><Dashboard /></Guard>} />
            <Route path="/reports" element={<Guard module="reports"><Reports /></Guard>} />
            <Route path="/orders" element={<Guard module="orders"><Orders /></Guard>} />
            <Route path="/orders/:id" element={<Guard module="orders"><OrderDetail /></Guard>} />
            <Route path="/customers" element={<Guard module="customers"><Customers /></Guard>} />
            <Route path="/customers/:id" element={<Guard module="customers"><CustomerDetail /></Guard>} />
            <Route path="/customer-groups" element={<Guard module="customers"><Groups /></Guard>} />
            <Route path="/reviews" element={<Guard module="reviews"><Reviews /></Guard>} />
            <Route path="/products" element={<Guard module="products"><Products /></Guard>} />
            <Route path="/products/:id" element={<Guard module="products"><ProductEdit /></Guard>} />
            <Route path="/categories" element={<Guard module="categories"><Categories /></Guard>} />
            <Route path="/inventory" element={<Guard module="inventory"><Inventory /></Guard>} />
            <Route path="/media" element={<Guard module="media"><MediaLibrary /></Guard>} />
            <Route path="/coupons" element={<Guard module="promotions"><Coupons /></Guard>} />
            <Route path="/promotions" element={<Guard module="promotions"><Promotions /></Guard>} />
            <Route path="/campaigns" element={<Guard module="promotions"><Campaigns /></Guard>} />
            <Route path="/banners" element={<Guard module="content"><Banners /></Guard>} />
            <Route path="/notifications" element={<Guard module="notifications"><Notifications /></Guard>} />
            <Route path="/abandoned-carts" element={<Guard module="promotions"><AbandonedCarts /></Guard>} />
            <Route path="/home-builder" element={<Guard module="content"><HomeBuilder /></Guard>} />
            <Route path="/pages" element={<Guard module="content"><Pages /></Guard>} />
            <Route path="/pages/:id" element={<Guard module="content"><PageEditor /></Guard>} />
            <Route path="/texts" element={<Guard module="content"><Texts /></Guard>} />
            <Route path="/settings" element={<Guard module="settings"><Settings /></Guard>} />
            <Route path="/countries" element={<Guard module="settings"><Countries /></Guard>} />
            <Route path="/team" element={<Guard module="users" superOnly><Team /></Guard>} />
            <Route path="/roles" element={<Guard module="users" superOnly><Roles /></Guard>} />
            <Route path="/audit" element={<Guard module="audit"><Audit /></Guard>} />
            <Route path="/profile" element={<Profile />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </AppShell.Main>
    </AppShell>
  );
}

export function App() {
  const { me, loading } = useAuth();
  if (loading) return <Loading />;
  if (!me) {
    return (
      <Routes>
        <Route path="/setup" element={<SetupPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="*" element={<LoginPage />} />
      </Routes>
    );
  }
  if (me.mustChangePassword) return <ForcePasswordChange />;
  return <Shell />;
}
