/** What a User-Agent says in short: "Windows・Chrome". Only a label; browsers can claim anything. */
export function describeUserAgent(ua: string): string {
  const first = (names: [RegExp, string][]) => names.find(([pattern]) => pattern.test(ua))?.[1];
  // The order matters: most browsers also name the ones they descend from.
  const os = first([
    [/iPhone|iPod/, 'iPhone'],
    [/iPad/, 'iPad'],
    [/Android/, 'Android'],
    [/CrOS/, 'ChromeOS'],
    [/Windows/, 'Windows'],
    [/Macintosh/, 'Mac'],
    [/Linux/, 'Linux'],
  ]);
  const browser = first([
    [/Edg(e|A|iOS)?\//, 'Edge'],
    [/OPR\//, 'Opera'],
    [/Firefox\/|FxiOS\//, 'Firefox'],
    [/Chrome\/|CriOS\//, 'Chrome'],
    [/Safari\//, 'Safari'],
  ]);
  return [os, browser].filter(Boolean).join('・') || '不明';
}
