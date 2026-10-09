import { Transform } from 'class-transformer';
import {
  ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsEmail, IsEnum, IsIn, IsOptional, IsString, MaxLength, MinLength,
} from 'class-validator';
import { NEW_PASSWORD_MIN, PASSWORD_MAX, normalizeEmail } from '../../auth/dto/auth.dto.js';
import { ADMIN_CREATABLE_ROLES } from '../../auth/roles.js';
import { Role } from '../../generated/prisma/enums.js';

/** Admin-only: creates ADMIN / HYPERMARKET / HR_MANAGER accounts with a temporary password. */
export class CreateUserDto {
  @normalizeEmail() @IsEmail() email: string;
  @IsString() @MinLength(1) @MaxLength(100) name: string;
  @IsString() @MinLength(NEW_PASSWORD_MIN) @MaxLength(PASSWORD_MAX) password: string;
  @IsIn(ADMIN_CREATABLE_ROLES) role: Role;
}

/** What a PROJECT_MANAGER / SALES_PROMOTER may edit about themselves. Nothing else is accepted. */
export class UpdateProfileDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(100) name?: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @IsOptional() @IsString() @MaxLength(2000) bio?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ArrayUnique() @IsString({ each: true }) @MinLength(1, { each: true }) @MaxLength(50, { each: true })
  skills?: string[];
}

export class ListUsersQuery {
  @IsOptional() @IsEnum(Role) role?: Role;
  /** true = hired staff only, false = applicants only. */
  @IsOptional()
  @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value))
  @IsBoolean()
  hired?: boolean;
}
