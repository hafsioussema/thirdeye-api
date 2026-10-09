import { execSync } from 'node:child_process';

// Bring the test DB schema up to date before any e2e file runs.
export default function setup() {
  execSync('npx prisma migrate deploy', { stdio: 'inherit' });
}
