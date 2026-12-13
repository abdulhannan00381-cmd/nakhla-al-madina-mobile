/** Admin permission model: module × action. */
export const MODULES = [
  'dashboard',
  'products',
  'categories',
  'media',
  'inventory',
  'orders',
  'customers',
  'reviews',
  'promotions',
  'content',
  'notifications',
  'reports',
  'settings',
  'users',
  'audit',
] as const;
export type Module = (typeof MODULES)[number];

export const ACTIONS = ['view', 'create', 'edit', 'delete', 'export'] as const;
export type Action = (typeof ACTIONS)[number];

export type PermissionMap = Partial<Record<Module, Action[]>>;

const all = (): Action[] => [...ACTIONS];
const rw = (): Action[] => ['view', 'create', 'edit', 'delete', 'export'];

/** Built-in roles. "users" (team & roles) is reserved for Super Admin. */
export const BUILT_IN_ROLES: { name: string; description: string; isSuperAdmin?: boolean; permissions: PermissionMap }[] = [
  { name: 'Super Admin', description: 'Full access, including team members and roles', isSuperAdmin: true, permissions: Object.fromEntries(MODULES.map((m) => [m, all()])) },
  {
    name: 'Manager',
    description: 'Runs the store day to day; cannot manage team or roles',
    permissions: {
      dashboard: ['view'], products: rw(), categories: rw(), media: rw(), inventory: rw(), orders: rw(), customers: rw(), reviews: rw(),
      promotions: rw(), content: rw(), notifications: rw(), reports: ['view', 'export'], settings: ['view', 'edit'], audit: ['view'],
    },
  },
  { name: 'Order Staff', description: 'Processes and fulfils orders', permissions: { dashboard: ['view'], orders: ['view', 'edit', 'export'], customers: ['view'], products: ['view'], inventory: ['view'] } },
  { name: 'Inventory Staff', description: 'Maintains stock and product availability', permissions: { dashboard: ['view'], products: ['view', 'edit'], inventory: ['view', 'create', 'edit', 'export'], categories: ['view'], media: ['view'] } },
  {
    name: 'Content Editor',
    description: 'Edits app text, home layout, banners, pages and media',
    permissions: { dashboard: ['view'], content: rw(), media: rw(), products: ['view'], categories: ['view'], notifications: ['view', 'create', 'edit'] },
  },
  { name: 'Support Agent', description: 'Helps customers and views their orders', permissions: { dashboard: ['view'], customers: ['view', 'edit'], orders: ['view', 'edit'], reviews: ['view', 'edit'] } },
  { name: 'Read-only', description: 'Can view everything except team and audit', permissions: Object.fromEntries(MODULES.filter((m) => m !== 'users' && m !== 'audit').map((m) => [m, ['view']])) },
];

export function can(perms: PermissionMap, isSuperAdmin: boolean, module: Module, action: Action): boolean {
  if (isSuperAdmin) return true;
  if (module === 'users') return false; // only Super Admin manages users and roles
  return (perms[module] ?? []).includes(action);
}

export function sanitizePermissions(input: unknown): PermissionMap {
  const out: PermissionMap = {};
  if (!input || typeof input !== 'object') return out;
  for (const m of MODULES) {
    if (m === 'users') continue;
    const v = (input as Record<string, unknown>)[m];
    if (Array.isArray(v)) {
      const acts = ACTIONS.filter((a) => v.includes(a));
      if (acts.length) out[m] = acts.includes('view') ? acts : (['view', ...acts] as Action[]);
    }
  }
  return out;
}
