/** "s2600001 山田 太郎"; the number alone when it is also the name. */
export function accountLabel(account: { studentNumber: string; displayName: string }): string {
  return account.displayName === account.studentNumber
    ? account.studentNumber
    : `${account.studentNumber} ${account.displayName}`;
}
