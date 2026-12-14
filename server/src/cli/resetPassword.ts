// Admin CLI: reset any user's password (including TEACHER accounts) safely
// using the app's scrypt hasher, and revoke all existing sessions.
//
// Usage (from repo root):
//   npm --prefix server run reset-password -- <studentNumber> [newPassword] [--no-force-change]
// In the server container (topology B), compiled into dist:
//   docker compose -f docker-compose.prod.yml exec server \
//     node server/dist/cli/resetPassword.js <studentNumber> [newPassword] [--no-force-change]
//
// If [newPassword] is omitted, a random initial password is generated and
// printed once.
import '../lib/loadEnv.ts';
import { prisma } from '../lib/prisma.ts';
import { hashPassword } from '../lib/password.ts';
import { generateInitialPassword } from '../lib/provisioning.ts';

async function main() {
  const args = process.argv.slice(2);
  const noForceChange = args.includes('--no-force-change');
  const positional = args.filter((a) => !a.startsWith('--'));

  const studentNumber = positional[0]?.trim();
  if (!studentNumber) {
    console.error(
      'Usage: npm --prefix server run reset-password -- <studentNumber> [newPassword] [--no-force-change]',
    );
    process.exitCode = 1;
    return;
  }

  const providedPassword = positional[1];
  if (providedPassword !== undefined && providedPassword.length < 8) {
    console.error('Error: newPassword must be at least 8 characters.');
    process.exitCode = 1;
    return;
  }

  const user = await prisma.user.findUnique({ where: { studentNumber } });
  if (!user) {
    console.error(`Error: user not found (${studentNumber})`);
    process.exitCode = 1;
    return;
  }

  const newPassword = providedPassword ?? generateInitialPassword();
  const passwordHash = await hashPassword(newPassword);
  const mustChangePassword = !noForceChange;

  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        mustChangePassword,
        initialPassword: null,
      },
    }),
    prisma.session.updateMany({
      where: { userId: user.id, revoked: false },
      data: { revoked: true },
    }),
    prisma.passwordResetRequest.updateMany({
      where: { userId: user.id, status: 'PENDING' },
      data: { status: 'APPROVED', resolvedAt: new Date() },
    }),
  ]);

  console.log(`Password reset for ${user.studentNumber} (${user.role})`);
  console.log(`mustChangePassword: ${mustChangePassword}`);
  if (providedPassword === undefined) {
    console.log(`Generated temporary password: ${newPassword}`);
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
