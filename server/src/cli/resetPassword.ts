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
import { CLI_ACTOR, recordAudit } from '../lib/auditLog.ts';
import { sql } from '../lib/db.ts';
import { hashPassword } from '../lib/password.ts';
import { generateInitialPassword } from '../lib/provisioning.ts';
import { findUserByStudentNumber } from '../lib/users.ts';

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

  const user = await findUserByStudentNumber(studentNumber);
  if (!user) {
    console.error(`Error: user not found (${studentNumber})`);
    process.exitCode = 1;
    return;
  }

  const newPassword = providedPassword ?? generateInitialPassword();
  const passwordHash = await hashPassword(newPassword);
  const mustChangePassword = !noForceChange;

  await sql.begin(async (tx) => {
    await tx`
      UPDATE users SET "passwordHash" = ${passwordHash}, "mustChangePassword" = ${mustChangePassword}, "initialPassword" = NULL
      WHERE id = ${user.id}`;
    await tx`UPDATE sessions SET revoked = true WHERE "userId" = ${user.id} AND NOT revoked`;
    await tx`
      UPDATE password_reset_requests SET status = 'APPROVED', "resolvedAt" = ${new Date()}
      WHERE "userId" = ${user.id} AND status = 'PENDING'`;
    await recordAudit(tx, CLI_ACTOR, { action: 'PASSWORD_REISSUED', userId: user.id });
  });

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
    await sql.end({ timeout: 5 });
  });
