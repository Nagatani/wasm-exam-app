// Setup for the `unit` project: the tests assert the documented defaults
// (2 judge slots, 4 grading workers, no judge URL, …), so a shell that
// exports any of these settings must not leak into them.
const PREFIXES = ['JUDGE_', 'GRADING_', 'LOGIN_', 'SESSION_', 'CSP_', 'ALLOW_SIGNUP', 'TRUST_PROXY'];

for (const key of Object.keys(process.env)) {
  if (PREFIXES.some((p) => key.startsWith(p))) delete process.env[key];
}
