import { prisma } from '../lib/prisma.js';
import { mediaUrls } from '../lib/images.js';

/** Approved accent palette — every option passes WCAG AA in both themes. */
export const ACCENTS = {
  avocado: { light: '#3F6B22', dark: '#A8D07A', label: 'Avocado' },
  sage: { light: '#2F6B5A', dark: '#9ACCB8', label: 'Sage' },
  mango: { light: '#8A5A00', dark: '#FFB547', label: 'Mango' },
} as const;
export type AccentKey = keyof typeof ACCENTS;

export interface BrandSettings {
  appName: string;
  logoMediaId: number | null;
  accent: AccentKey;
  announcement: { enabled: boolean; text: string; linkType: string; linkValue: string | null };
}
export interface ContactSettings {
  companyName: string;
  email: string;
  phone: string;
  whatsapp: string | null;
  address: string;
  hours: string;
  mapUrl: string | null;
}
export interface SocialSettings {
  facebook: string | null;
  instagram: string | null;
  linkedin: string | null;
  youtube: string | null;
  tiktok: string | null;
  x: string | null;
}
export interface PushClientSettings {
  android: { apiKey: string; appId: string; messagingSenderId: string; projectId: string; storageBucket?: string } | null;
  ios: { apiKey: string; appId: string; messagingSenderId: string; projectId: string; iosBundleId?: string } | null;
}
export interface StoreSettings {
  orderAlertEmail: string | null;
  lowStockAlertEmail: string | null;
  abandonedCartHours: number;
  abandonedCartEnabled: boolean;
  reviewsRequireApproval: boolean;
  invoiceFooter: string;
  taxRegistrationNumber: string | null;
  defaultCountry: string;
  supportedLocales: string[];
}
export interface PaymentSettings {
  cardProvider: 'tap' | 'none';
  tapPublishableKey: string | null;
  tapSandbox: boolean;
  /** Merchant id is not secret; secret key lives only in env TAP_SECRET_KEY. */
  tapMerchantId: string | null;
}

export const SETTING_DEFAULTS = {
  brand: { appName: 'Nakhla Al Madina', logoMediaId: null, accent: 'avocado', announcement: { enabled: false, text: '', linkType: 'NONE', linkValue: null } } as BrandSettings,
  contact: {
    companyName: 'Nakhla Al Madina Foodstuff Trading LLC',
    email: 'info@nakhlaalmadina.com',
    phone: '+971 509334538',
    whatsapp: null,
    address: 'Shop No. 68, Block No. 2, Aweer Fruits & Vegetables Market, Dubai, UAE',
    hours: 'Mon–Sat 09:00–18:00',
    mapUrl: null,
  } as ContactSettings,
  social: {
    facebook: 'https://www.facebook.com/NakhlaAlMadinaFoodstuff',
    instagram: 'https://www.instagram.com/nakhlalmadina/',
    linkedin: 'https://www.linkedin.com/company/110310449/',
    youtube: 'https://www.youtube.com/@NakhlaAlMadina',
    tiktok: 'https://www.tiktok.com/@nakhla.almadina.f',
    x: null,
  } as SocialSettings,
  push_client: { android: null, ios: null } as PushClientSettings,
  store: {
    orderAlertEmail: null,
    lowStockAlertEmail: null,
    abandonedCartHours: 6,
    abandonedCartEnabled: true,
    reviewsRequireApproval: true,
    invoiceFooter: 'Thank you for choosing Nakhla Al Madina.',
    taxRegistrationNumber: null,
    defaultCountry: 'AE',
    supportedLocales: ['en'],
  } as StoreSettings,
  payments: { cardProvider: 'tap', tapPublishableKey: null, tapSandbox: true, tapMerchantId: null } as PaymentSettings,
};
export type SettingKey = keyof typeof SETTING_DEFAULTS;
export const PUBLIC_SETTINGS: SettingKey[] = ['brand', 'contact', 'social', 'push_client'];

export async function getSetting<K extends SettingKey>(key: K): Promise<(typeof SETTING_DEFAULTS)[K]> {
  const row = await prisma.appSetting.findUnique({ where: { key } });
  return { ...SETTING_DEFAULTS[key], ...((row?.value as object) ?? {}) } as (typeof SETTING_DEFAULTS)[K];
}

export async function setSetting<K extends SettingKey>(key: K, value: (typeof SETTING_DEFAULTS)[K]) {
  await prisma.appSetting.upsert({
    where: { key },
    create: { key, value: value as object, isPublic: PUBLIC_SETTINGS.includes(key) },
    update: { value: value as object },
  });
}

export async function publicSettings() {
  const [brand, contact, social, push] = await Promise.all([getSetting('brand'), getSetting('contact'), getSetting('social'), getSetting('push_client')]);
  const payments = await getSetting('payments');
  let logo = null;
  if (brand.logoMediaId) {
    const m = await prisma.media.findUnique({ where: { id: brand.logoMediaId } });
    logo = mediaUrls(m?.storageKey);
  }
  return {
    brand: { ...brand, logo, accentColors: ACCENTS[brand.accent] ?? ACCENTS.avocado },
    contact,
    social,
    push,
    payments: { cardAvailable: payments.cardProvider === 'tap' && !!process.env.TAP_SECRET_KEY },
  };
}
