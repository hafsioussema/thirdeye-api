import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsString, MaxLength, MinLength } from 'class-validator';
import { Role } from '../../generated/prisma/enums.js';
import { SELF_SIGNUP_ROLES } from '../roles.js';

export const normalizeEmail = () =>
  Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value));

/** Password policy lives here only. Max length bounds the cost of hashing. */
export const NEW_PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

export class LoginDto {
  @normalizeEmail() @IsEmail() email: string;
  @IsString() @MaxLength(PASSWORD_MAX) password: string;
}

export class ChangePasswordDto {
  @IsString() @MaxLength(PASSWORD_MAX) currentPassword: string;
  @IsString() @MinLength(NEW_PASSWORD_MIN) @MaxLength(PASSWORD_MAX) newPassword: string;
}

/** Public sign-up. `role` is an allowlist (COMPANY / PROJECT_MANAGER / SALES_PROMOTER); nothing else is accepted. */
export class RegisterDto {
  @normalizeEmail() @IsEmail() email: string;
  @IsString() @MinLength(1) @MaxLength(100) name: string;
  @IsString() @MinLength(NEW_PASSWORD_MIN) @MaxLength(PASSWORD_MAX) password: string;
  @IsIn(SELF_SIGNUP_ROLES) role: Role;
}
