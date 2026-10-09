import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { env } from './env.js';
import { DOCS_PATH, setupSwagger } from './swagger.js';

/** Shared by main.ts and the e2e tests so tests exercise the real HTTP setup. */
export function setupApp(app: NestExpressApplication) {
  if (env.trustProxy) app.set('trust proxy', env.trustProxy);
  app.setGlobalPrefix('api');
  // Swagger UI needs inline scripts/styles, so the docs path gets helmet without CSP; everything else is strict.
  const strict = helmet();
  const docs = helmet({ contentSecurityPolicy: false });
  app.use((req: Request, res: Response, next: NextFunction) => (req.path.startsWith(`/${DOCS_PATH}`) ? docs : strict)(req, res, next));
  app.use(cookieParser());
  app.enableCors({ origin: env.corsOrigins, credentials: true }); // allowlist, never '*'
  // whitelist + forbid: unknown fields (e.g. a smuggled `role`) are rejected, not silently kept.
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  if (env.swaggerEnabled) setupSwagger(app);
  app.enableShutdownHooks();
}
