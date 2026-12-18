/**
 * Offline compromised / predictable password screening (AI-05: no raw password ever leaves
 * the process). This is a SEED list for P0.4: common long passwords and passphrases seen in
 * public breach corpora, plus structural checks for low-entropy patterns. Maintaining a full
 * breach corpus (list source, size, update cadence) is a Deliverable 11 item (P0.4 report).
 */

const BLOCKED = new Set(
  [
    'passwordpassword',
    'passwordpassword1',
    'password1234567',
    'password12345678',
    'password123456789',
    'passw0rdpassw0rd',
    'iloveyouiloveyou',
    'qwertyuiopasdfgh',
    'qwertyuiopasdfghjkl',
    'qwertyuiopasdfghjklzxcvbnm',
    'qwertyqwertyqwerty',
    'asdfghjklasdfghjkl',
    'zxcvbnmzxcvbnm',
    '1q2w3e4r5t6y7u8i',
    '1qaz2wsx3edc4rfv',
    '1qaz2wsx3edc4rfv5tgb',
    'q1w2e3r4t5y6u7i8',
    'abcdefghijklmnop',
    'abcdefghijklmnopqrstuvwxyz',
    'abc123abc123abc123',
    'letmeinletmein',
    'letmeinletmeinletmein',
    'welcomewelcome',
    'welcome12345678',
    'welcometothejungle',
    'changemechangeme',
    'changeme12345678',
    'administrator123',
    'administrator1234',
    'adminadminadmin',
    'admin12345678910',
    'correcthorsebatterystaple',
    'correct horse battery staple',
    'trustno1trustno1',
    'football12345678',
    'baseballbaseball',
    'sunshinesunshine',
    'princessprincess',
    'superman12345678',
    'dragondragondragon',
    'monkeymonkeymonkey',
    'masterkeymasterkey',
    'iloveyou12345678',
    'thequickbrownfox',
    'thequickbrownfoxjumpsoverthelazydog',
    'mypasswordispassword',
    'thisismypassword',
    'thisisapassword',
    'secretpassword123',
    'supersecretpassword',
    'stockwisestockwise',
    'stockwise12345678',
    'stockwisepassword',
    'katasandikatasandi',
    'katasandi12345678',
    'rahasiarahasia123',
    'indonesiaraya1945',
    'indonesia12345678',
    'jakarta123456789',
    'bismillah12345678',
    'bismillahirrahmanirrahim',
    'alhamdulillah123',
  ].map((p) => p.toLowerCase()),
);

const KEYBOARD_ROWS = [
  '1234567890',
  'qwertyuiop',
  'asdfghjkl',
  'zxcvbnm',
  'abcdefghijklmnopqrstuvwxyz',
];

function isSequential(s: string): boolean {
  for (const row of KEYBOARD_ROWS) {
    const cycle = row.repeat(Math.ceil(s.length / row.length) + 2);
    const rev = [...cycle].reverse().join('');
    if (cycle.includes(s) || rev.includes(s)) return true;
  }
  return false;
}

export function isBlockedPassword(normalized: string): boolean {
  const lower = normalized.toLowerCase();
  if (BLOCKED.has(lower)) return true;
  const compact = lower.replace(/\s+/g, '');
  if (BLOCKED.has(compact)) return true;
  // Too few distinct characters (e.g. "aaaaaaaaaaaaaaaa", "abababababababab").
  if (new Set(compact).size < 5) return true;
  // Pure keyboard or alphabet runs ("123456789012345", "qwertyuiopqwerty").
  if (isSequential(compact)) return true;
  // A short unit repeated ("Summer2024Summer2024", "abc123abc123abc123").
  for (let unit = 1; unit <= compact.length / 2; unit++) {
    if (
      compact.length % unit === 0 &&
      compact.slice(0, unit).repeat(compact.length / unit) === compact
    ) {
      return true;
    }
  }
  return false;
}
