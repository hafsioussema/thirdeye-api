import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { env } from '../env.js';
import { UsersModule } from '../users/users.module.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';

@Module({
  imports: [
    UsersModule,
    JwtModule.register({
      secret: env.jwtSecret,
      signOptions: { algorithm: 'HS256', issuer: env.jwtIssuer, audience: env.jwtAudience, expiresIn: env.accessTtlSeconds },
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService],
  exports: [JwtModule], // AuthGuard (registered globally in AppModule) needs JwtService
})
export class AuthModule {}
