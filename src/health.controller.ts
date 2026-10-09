import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { PrismaService } from './prisma/prisma.service.js';
import { Public } from './auth/decorators.js';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @ApiOperation({ summary: 'Liveness + database check', description: 'Public. Returns 500 if the database is unreachable.' })
  @Public() @Get()
  async check() {
    await this.prisma.$queryRaw`SELECT 1`; // 500 if the DB is unreachable
    return { status: 'ok' };
  }
}
