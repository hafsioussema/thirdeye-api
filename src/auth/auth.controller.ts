import { Body, Controller, HttpCode, Post, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiOkResponse, ApiCreatedResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { CookieOptions, Response } from 'express';
import { env } from '../env.js';
import { SESSION_SCHEMA } from '../swagger-schemas.js';
import { AuthService, ClientMeta, Issued } from './auth.service.js';
import { AllowRestricted, AnyRole, CurrentUser, Public } from './decorators.js';
import type { AuthedRequest, Principal } from './decorators.js';
import { ChangePasswordDto, LoginDto, RegisterDto } from './dto/auth.dto.js';

export const REFRESH_COOKIE = 'refresh_token';
const COOKIE_BASE: CookieOptions = {
  httpOnly: true, // JS can never read it (XSS-proof)
  secure: env.isProd || env.cookieSameSite === 'none',
  sameSite: env.cookieSameSite,
  path: '/api/auth', // only sent to the auth endpoints
};

const meta = (req: AuthedRequest): ClientMeta => ({ ip: req.ip, userAgent: req.headers['user-agent'] });
const strict = { default: { limit: 10, ttl: 60_000 } }; // per IP; per-account lockout is in AuthService

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @ApiOperation({
    summary: 'Sign up (COMPANY, PROJECT_MANAGER or SALES_PROMOTER)',
    description:
      'Public, 5/min/IP. Any other role is rejected with 400. Logs the user in: same response as login and sets the refresh cookie. ' +
      'Project managers / sales promoters start as applicants (`hiredAt: null`) until an HR_MANAGER hires them. 409 if the email exists.',
  })
  @ApiCreatedResponse({ schema: SESSION_SCHEMA })
  @Public() @Throttle({ default: { limit: 5, ttl: 60_000 } }) @Post('register')
  async register(@Body() dto: RegisterDto, @Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response) {
    return this.respond(res, await this.auth.register(dto, meta(req)));
  }

  @ApiOperation({
    summary: 'Log in',
    description:
      'Public, 10/min/IP. Returns an access token and sets the httpOnly `refresh_token` cookie. Wrong email, wrong password, locked ' +
      'and deactivated accounts all return the same 401. 5 failures lock the account for 15 minutes.',
  })
  @ApiOkResponse({ schema: SESSION_SCHEMA })
  @Public() @Throttle(strict) @HttpCode(200) @Post('login')
  async login(@Body() dto: LoginDto, @Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response) {
    return this.respond(res, await this.auth.login(dto.email, dto.password, meta(req)));
  }

  @ApiOperation({
    summary: 'Get a new access token',
    description:
      'Public; reads the `refresh_token` cookie and rotates it (each token works once; replaying an old one ends the session). ' +
      'Call on app start and on any 401, one at a time.',
  })
  @ApiCookieAuth(REFRESH_COOKIE)
  @ApiOkResponse({ schema: SESSION_SCHEMA })
  @Public() @Throttle(strict) @HttpCode(200) @Post('refresh')
  async refresh(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response) {
    try {
      return this.respond(res, await this.auth.refresh(req.cookies?.[REFRESH_COOKIE], meta(req)));
    } catch (e) {
      res.clearCookie(REFRESH_COOKIE, COOKIE_BASE); // dead token: stop the browser resending it
      throw e;
    }
  }

  @ApiOperation({ summary: 'Log out this device', description: 'Public; deletes the session of the refresh cookie and clears it. Idempotent.' })
  @ApiCookieAuth(REFRESH_COOKIE)
  @Public() @HttpCode(204) @Post('logout')
  async logout(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.cookies?.[REFRESH_COOKIE]);
    res.clearCookie(REFRESH_COOKIE, COOKIE_BASE);
  }

  @ApiOperation({ summary: 'Log out every device', description: 'Any role. Allowed while the account is restricted.' })
  @ApiBearerAuth()
  @AnyRole() @AllowRestricted() @HttpCode(204) @Post('logout-all')
  async logoutAll(@CurrentUser() user: Principal, @Res({ passthrough: true }) res: Response) {
    await this.auth.logoutAll(user);
    res.clearCookie(REFRESH_COOKIE, COOKIE_BASE);
  }

  @ApiOperation({
    summary: 'Change own password',
    description:
      'Any role, allowed while restricted; the only way out of `mustChangePassword`. Signs out all other devices. ' +
      '400 if the current password is wrong (not 401, so clients do not treat it as an expired session). 10/min/IP.',
  })
  @ApiBearerAuth()
  @AnyRole() @AllowRestricted() @Throttle(strict) @HttpCode(204) @Post('change-password')
  async changePassword(@CurrentUser() user: Principal, @Body() dto: ChangePasswordDto) {
    await this.auth.changePassword(user, dto.currentPassword, dto.newPassword);
  }

  private respond(res: Response, issued: Issued) {
    const { refreshToken, refreshExpiresAt, ...body } = issued;
    res.cookie(REFRESH_COOKIE, refreshToken, { ...COOKIE_BASE, expires: refreshExpiresAt });
    return body;
  }
}
