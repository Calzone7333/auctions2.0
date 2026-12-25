// Common passwords that would otherwise pass the policy (8+ chars, a letter and a number).
// Compared after lower-casing. Extend from a breach corpus (e.g. HIBP top list) before launch.
export const COMMON_PASSWORDS = new Set([
  'password1', 'password12', 'password123', 'password1234', 'passw0rd', 'p@ssw0rd', 'p@ssword1', 'pa55word', 'pass1234',
  'qwerty123', 'qwerty1234', 'qwerty12', 'qwertyuiop1', 'asdf1234', 'asdfgh123', 'zxcvbnm1', '1q2w3e4r', '1q2w3e4r5t',
  'q1w2e3r4', 'q1w2e3r4t5', 'abc12345', 'abcd1234', 'abc123456', 'a1b2c3d4', 'aa123456', 'test1234', 'test12345',
  'iloveyou1', 'iloveyou2', 'welcome1', 'welcome123', 'welcome@123', 'admin123', 'admin1234', 'admin@123', 'letmein1',
  'letmein123', 'monkey123', 'dragon123', 'master123', 'sunshine1', 'princess1', 'football1', 'baseball1', 'shadow123',
  'superman1', 'batman123', 'trustno1', 'michael1', 'charlie1', 'computer1', 'freedom1', 'whatever1', 'hello123',
  'hello1234', 'india123', 'india@123', 'bharat123', 'chennai123', 'mumbai123', 'delhi123', 'krishna123', 'ganesh123',
  'sairam123', 'om123456', 'love1234', 'lovely123', 'mother123', 'family123', 'august2026', 'december2026', 'summer2026',
  'winter2026', 'spring2026', 'changeme1', 'default1', 'secret123', 'user1234', 'login123', 'auction123', 'auctionhub1',
  'auctionhub123', 'bank1234', 'property1', 'welcome2026', 'password2026', 'pass@123', 'pass@1234', 'india@2026',
]);
