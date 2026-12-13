/**
 * Reference data seeding, shared by prisma/seed.ts and the test suite.
 * Creates rows that are missing and never overwrites dashboard edits.
 */
import { prisma } from '../lib/prisma.js';
import { DEFAULT_TEXTS } from '../content/default-texts.js';
import { SETTING_DEFAULTS, PUBLIC_SETTINGS, type SettingKey } from './settings.js';
import { ensureRoles } from './bootstrap.js';

/** GCC markets named on the website. Only the UAE is enabled until the owner confirms the rest. */
const COUNTRIES = [
  { code: 'AE', name: 'United Arab Emirates', localCurrency: 'AED', localMinorUnit: 2, isEnabled: true, sortOrder: 1 },
  { code: 'OM', name: 'Oman', localCurrency: 'OMR', localMinorUnit: 3, isEnabled: false, sortOrder: 2 },
  { code: 'QA', name: 'Qatar', localCurrency: 'QAR', localMinorUnit: 2, isEnabled: false, sortOrder: 3 },
  { code: 'BH', name: 'Bahrain', localCurrency: 'BHD', localMinorUnit: 3, isEnabled: false, sortOrder: 4 },
  { code: 'KW', name: 'Kuwait', localCurrency: 'KWD', localMinorUnit: 3, isEnabled: false, sortOrder: 5 },
];

/** Categories as they exist on the WooCommerce store (exact names), plus collections from the Services page. */
const CATEGORIES = [
  { name: 'Fruits', slug: 'fruits', externalId: 'wc-cat-20', sortOrder: 1, isEnabled: true },
  { name: 'Vegetable', slug: 'vegetable', externalId: 'wc-cat-21', sortOrder: 2, isEnabled: true },
  { name: 'Egg', slug: 'egg', externalId: 'wc-cat-22', sortOrder: 3, isEnabled: true },
  // Services listed on the website with no products yet: created disabled so the owner can add products and enable them.
  { name: 'Raw Meat', slug: 'raw-meat', sortOrder: 4, isEnabled: false },
  { name: 'Bulk Commodities', slug: 'bulk-commodities', sortOrder: 5, isEnabled: false, description: 'Grains, pulses and rice' },
];

const ABOUT_HTML = `<h2>Rooted in Trust, Growing for the Future</h2>
<p>Nakhla Al Madina Foodstuff Trading LLC was established with a singular mission: to redefine the food supply chain across the GCC. Based in the heart of Dubai’s vibrant trading hub, we specialize in the sourcing and distribution of premium fruits, vegetables, and meats.</p>
<p>We don’t just move products; we manage quality. By partnering with the world’s most sustainable farms and utilizing advanced cold-chain logistics, we ensure that every item arriving at your facility is as fresh as the day it was harvested.</p>
<h3>Global Sourcing</h3>
<p>Hand-picking the finest produce from international farms to ensure a year-round supply of seasonal favorites.</p>
<h3>Uncompromising Quality</h3>
<p>Every shipment undergoes rigorous inspection to meet international food safety and hygiene standards.</p>
<h3>GCC Logistics</h3>
<p>Efficient distribution networks serving the UAE, Oman, Qatar, Bahrain, and Kuwait with speed and precision.</p>`;

const FAQ_HTML = `<h3>Why choose Nakhla Al Madina for your food supply?</h3>
<p>We combine global sourcing expertise with local market knowledge. With over 4,000 metric tons distributed, we offer the reliability, scale, and premium quality that businesses across the GCC trust.</p>
<h3>Which regions do you currently serve?</h3>
<p>We are headquartered in Dubai and provide robust distribution services across the UAE, Oman, Qatar, Bahrain, and Kuwait.</p>
<h3>What types of food products do you supply in bulk?</h3>
<p>We specialize in fresh seasonal fruits, premium vegetables, high-quality raw meats (beef and poultry), and essential food commodities like rice, pulses, and grains.</p>
<h3>How do you ensure the freshness of your products?</h3>
<p>We utilize a strictly monitored cold-chain logistics network. From the point of harvest to final delivery, our products are stored and transported at optimal temperatures to preserve peak freshness.</p>
<h3>Can you handle large-scale orders for hotels and retail chains?</h3>
<p>Yes. We specialize in B2B bulk supply and have the infrastructure to manage high-volume, recurring orders while maintaining consistent quality and competitive pricing.</p>
<h3>How can I request a quote or place an order?</h3>
<p>You can reach out via our contact form, email us at info@nakhlaalmadina.com, or call our Dubai office. Our representatives will provide a customized quote based on your specific volume requirements.</p>`;

/** Published pages carry the company's own website copy; legal pages do not exist on the site, so they start as empty drafts. */
const PAGES = [
  { slug: 'about', title: 'About Nakhla Al Madina', html: ABOUT_HTML, publish: true },
  { slug: 'faq', title: 'Frequently Asked Questions', html: FAQ_HTML, publish: true },
  { slug: 'privacy-policy', title: 'Privacy Policy', html: '', publish: false },
  { slug: 'terms', title: 'Terms & Conditions', html: '', publish: false },
  { slug: 'returns', title: 'Returns & Refunds', html: '', publish: false },
  { slug: 'delivery', title: 'Delivery Information', html: '', publish: false },
];

async function seedCountries() {
  for (const c of COUNTRIES) {
    // Fees, minimum order and tax stay at 0 until the owner sets them (never assumed).
    await prisma.country.upsert({ where: { code: c.code }, update: {}, create: { ...c, pricingMode: 'AED' } });
  }
}

async function seedGroups() {
  await prisma.customerGroup.upsert({ where: { code: 'retail' }, update: {}, create: { code: 'retail', name: 'Retail', isDefault: true } });
  await prisma.customerGroup.upsert({ where: { code: 'wholesale' }, update: {}, create: { code: 'wholesale', name: 'Wholesale' } });
}

async function seedCategories() {
  await prisma.category.upsert({
    where: { slug: 'avocado-collection' },
    update: {},
    create: { name: 'Avocado Collection', slug: 'avocado-collection', systemKey: 'avocado', sortOrder: 0, isEnabled: true, description: 'Our signature avocados' },
  });
  for (const c of CATEGORIES) await prisma.category.upsert({ where: { slug: c.slug }, update: {}, create: c });
}

async function seedHome() {
  if ((await prisma.homeSection.count()) > 0) return;
  const bySlug = async (slug: string) => (await prisma.category.findUniqueOrThrow({ where: { slug } })).id;
  const sections = [
    { type: 'hero', layout: 'feature' },
    { type: 'avocado_spotlight', title: 'Avocado Spotlight', subtitle: 'Creamy, ripe and hand-picked', layout: 'feature', maxItems: 8 },
    { type: 'categories', title: 'Shop by category', layout: 'rail' },
    { type: 'products', title: 'Fresh fruits', source: `category:${await bySlug('fruits')}`, layout: 'rail', maxItems: 10 },
    { type: 'promo_banners', layout: 'rail' },
    { type: 'products', title: 'Vegetables', source: `category:${await bySlug('vegetable')}`, layout: 'rail', maxItems: 10 },
    { type: 'products', title: 'Eggs', source: `category:${await bySlug('egg')}`, layout: 'rail', maxItems: 10 },
    { type: 'recently_viewed', title: 'Recently viewed', layout: 'rail', maxItems: 10 },
  ];
  await prisma.homeSection.createMany({ data: sections.map((s, i) => ({ ...s, sortOrder: i + 1 })) });
}

async function seedPages() {
  for (const p of PAGES) {
    if (await prisma.page.findUnique({ where: { slug: p.slug } })) continue;
    await prisma.page.create({
      data: {
        slug: p.slug,
        title: p.title,
        draftHtml: p.html,
        status: p.publish ? 'PUBLISHED' : 'DRAFT',
        publishedHtml: p.publish ? p.html : null,
        publishedAt: p.publish ? new Date() : null,
        versions: { create: [{ title: p.title, html: p.html, action: p.publish ? 'publish' : 'draft' }] },
      },
    });
  }
}

async function seedTexts() {
  const existing = new Set((await prisma.textEntry.findMany({ where: { locale: 'en' }, select: { key: true } })).map((t) => t.key));
  const missing = Object.entries(DEFAULT_TEXTS).filter(([k]) => !existing.has(k));
  if (missing.length) {
    await prisma.textEntry.createMany({
      data: missing.map(([key, t]) => ({ key, locale: 'en', value: t.value, defaultValue: t.value, group: t.group, description: t.description ?? null })),
    });
  }
  // Keep defaultValue in sync so "Reset to default" restores the current shipped copy.
  for (const [key, t] of Object.entries(DEFAULT_TEXTS)) {
    await prisma.textEntry.updateMany({ where: { key, locale: 'en', NOT: { defaultValue: t.value } }, data: { defaultValue: t.value } });
  }
  return missing.length;
}

async function seedSettings() {
  for (const key of Object.keys(SETTING_DEFAULTS) as SettingKey[]) {
    await prisma.appSetting.upsert({
      where: { key },
      update: {},
      create: { key, value: SETTING_DEFAULTS[key] as object, isPublic: PUBLIC_SETTINGS.includes(key) },
    });
  }
}

export async function seedReferenceData() {
  await ensureRoles();
  await seedCountries();
  await seedGroups();
  await seedCategories();
  await seedHome();
  await seedPages();
  const texts = await seedTexts();
  await seedSettings();
  return { texts };
}
