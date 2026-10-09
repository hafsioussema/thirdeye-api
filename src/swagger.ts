import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { REFRESH_COOKIE } from './auth/auth.controller.js';

export const DOCS_PATH = 'api/docs';

/** OpenAPI docs: UI at /api/docs, raw JSON at /api/docs-json. DTO schemas are inferred from the class-validator DTOs by the Nest CLI plugin (see nest-cli.json). */
export function setupSwagger(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle('ThirdEye API')
    .setDescription(
      'JWT auth with role-based authorization. Log in via `POST /auth/login`, then click **Authorize** and paste the `accessToken`.\n\n' +
        'The refresh token is an httpOnly cookie; `/auth/refresh` and `/auth/logout` read it, so try them from the app, not from this page.\n\n' +
        'Full rules: `docs/AUTH.md`.',
    )
    .setVersion('1.0')
    .addBearerAuth()
    .addCookieAuth(REFRESH_COOKIE, undefined, 'refresh_token')
    .build();
  SwaggerModule.setup(DOCS_PATH, app, SwaggerModule.createDocument(app, config), {
    swaggerOptions: { persistAuthorization: true },
  });
}
