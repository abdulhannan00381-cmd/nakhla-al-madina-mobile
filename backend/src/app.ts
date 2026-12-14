import Fastify, { type FastifyError } from 'fastify';
import path from 'node:path';
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { hasZodFastifySchemaValidationErrors, jsonSchemaTransform, serializerCompiler, validatorCompiler, type ZodTypeProvider } from 'fastify-type-provider-zod';
import { Prisma } from '@prisma/client';
import { adminOrigins, env, isProd } from './config/env.js';
import { loggerOptions } from './lib/logger.js';
import { AppError } from './lib/errors.js';
import { uploadRoot } from './lib/images.js';
import authPlugin from './plugins/auth.js';
import publicRoutes from './modules/public/routes.js';
import customerRoutes from './modules/customer/routes.js';
import paymentRoutes from './modules/payments/routes.js';
import adminRoutes from './modules/admin/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export async function buildApp() {
  const app = Fastify({
    logger: env.NODE_ENV === 'test' ? false : loggerOptions,
    trustProxy: env.TRUST_PROXY || isProd,
    bodyLimit: 1_048_576,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        styleSrc: ["'self'", "'unsafe-inline'"],
        scriptSrc: ["'self'"],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        frameAncestors: ["'none'"],
        // Only ask browsers to upgrade to HTTPS when the site is served over HTTPS;
        // on a plain-HTTP dev server it breaks every script and image request.
        upgradeInsecureRequests: env.PUBLIC_BASE_URL.startsWith('https://') ? [] : null,
      },
    },
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    hsts: isProd ? { maxAge: 31536000, includeSubDomains: true } : false,
  });

  // Native mobile apps send no Origin header; browsers are restricted to the admin origins.
  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      cb(null, adminOrigins.includes(origin));
    },
    credentials: false,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  });

  await app.register(rateLimit, { global: true, max: 300, timeWindow: '1 minute', allowList: env.NODE_ENV === 'test' ? () => true : undefined });
  await app.register(multipart, { limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024, files: 10, fields: 20 } });

  await app.register(swagger, {
    openapi: {
      info: { title: 'Nakhla Al Madina API', version: '1.0.0', description: 'Public, customer, admin and payment endpoints. Money is in integer minor units.' },
      components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
    },
    transform: jsonSchemaTransform,
  });
  await app.register(swaggerUi, { routePrefix: '/api/docs', staticCSP: true });

  await app.register(authPlugin);

  app.setErrorHandler((err: FastifyError, req, reply) => {
    if (hasZodFastifySchemaValidationErrors(err)) {
      return reply.status(400).send({ error: { code: 'VALIDATION_ERROR', message: 'Some fields are invalid', details: err.validation.map((v) => ({ field: v.instancePath.replace(/^\//, '').replace(/\//g, '.'), message: v.message })) } });
    }
    if (err instanceof AppError) {
      return reply.status(err.statusCode).send({ error: { code: err.code, message: err.message, details: err.details } });
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      if (err.code === 'P2002') return reply.status(409).send({ error: { code: 'DUPLICATE', message: 'A record with this value already exists', details: err.meta?.target } });
      if (err.code === 'P2025') return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Record not found' } });
      if (err.code === 'P2003') return reply.status(409).send({ error: { code: 'IN_USE', message: 'This record is in use and cannot be removed' } });
    }
    if (err.statusCode === 429) return reply.status(429).send({ error: { code: 'RATE_LIMITED', message: 'Too many requests, please slow down' } });
    if (err.statusCode && err.statusCode < 500) return reply.status(err.statusCode).send({ error: { code: err.code ?? 'BAD_REQUEST', message: err.message } });
    req.log.error({ err: { message: err.message, stack: err.stack } }, 'unhandled error');
    return reply.status(500).send({ error: { code: 'INTERNAL', message: 'Something went wrong' } });
  });

  app.get('/api/health', { schema: { hide: true } }, async () => ({ ok: true, time: new Date().toISOString() }));

  await app.register(publicRoutes, { prefix: '/api/public' });
  await app.register(customerRoutes, { prefix: '/api' });
  await app.register(paymentRoutes, { prefix: '/api/payments' });
  await app.register(adminRoutes, { prefix: '/api/admin' });

  // Uploaded media (re-encoded WebP only), long cache: file names are random and immutable.
  const uploads = uploadRoot();
  if (!existsSync(uploads)) mkdirSync(uploads, { recursive: true });
  await app.register(fastifyStatic, {
    root: uploads,
    prefix: '/media/',
    decorateReply: false,
    index: false,
    list: false,
    allowedPath: (p) => /^\/[a-f0-9]{32}\/(orig|detail|card|thumb)\.webp$/.test(p),
    setHeaders: (reply) => {
      reply.header('Cache-Control', 'public, max-age=31536000, immutable');
      reply.header('X-Content-Type-Options', 'nosniff');
    },
  });

  // Admin dashboard SPA (built by /admin), served from the same origin.
  const adminDist = path.resolve(here, '../../admin/dist');
  if (existsSync(adminDist)) {
    await app.register(fastifyStatic, { root: adminDist, prefix: '/admin/', decorateReply: true, wildcard: false });
    app.get('/admin/*', { schema: { hide: true } }, (req, reply) => {
      const file = path.join(adminDist, (req.params as { '*': string })['*']);
      if (file.startsWith(adminDist) && existsSync(file) && !file.endsWith(path.sep)) return reply.sendFile(path.relative(adminDist, file), adminDist);
      return reply.header('Cache-Control', 'no-store').sendFile('index.html', adminDist);
    });
    app.get('/admin', { schema: { hide: true } }, (_req, reply) => reply.redirect('/admin/'));
    app.get('/', { schema: { hide: true } }, (_req, reply) => reply.redirect('/admin/'));
  }

  return app;
}

export type App = Awaited<ReturnType<typeof buildApp>>;
