// Creates the first ADMIN (who then creates Hypermarket / HR Manager accounts). Safe to re-run:
// an existing account is never modified. Run: npm run seed  (or in Docker: node dist/seed.js)
import { hashPassword } from './auth/password.js';
import './env.js'; // loads .env
import { PrismaClient } from './generated/prisma/client.js';

const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.SEED_ADMIN_PASSWORD;
if (!email || !password || password.length < 12) {
  throw new Error('Set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD (min 12 chars)');
}

const prisma = new PrismaClient();
const existing = await prisma.user.findUnique({ where: { email } });
if (existing) {
  console.log(`User ${email} already exists, nothing to do`);
} else {
  await prisma.user.create({
    data: { email, name: process.env.SEED_ADMIN_NAME ?? 'Admin', role: 'ADMIN', passwordHash: await hashPassword(password) },
  });
  console.log(`Created ADMIN ${email}`);
}
await prisma.$disconnect();
