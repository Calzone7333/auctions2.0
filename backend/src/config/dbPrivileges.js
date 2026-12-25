/**
 * Decide from `SHOW GRANTS` output whether an account is too powerful for this app.
 * Pure function so it can be unit-tested without a database. Returns human-readable reasons
 * (privilege names only; grants never contain passwords).
 */
const DANGEROUS_SCHEMA_PRIVS = ['ALL PRIVILEGES', 'DROP', 'ALTER', 'CREATE', 'GRANT OPTION', 'INDEX', 'REFERENCES', 'TRIGGER', 'EVENT', 'CREATE ROUTINE', 'ALTER ROUTINE'];

export function findPrivilegeProblems(grantLines) {
  const problems = [];
  for (const line of grantLines) {
    const m = /^GRANT (.+?) ON (\S+) TO /i.exec(line);
    if (!m) continue;
    const privs = m[1].toUpperCase();
    const target = m[2].replace(/`/g, '');
    if (/WITH GRANT OPTION/i.test(line)) problems.push(`can grant privileges to others (${target})`);
    if (target === '*.*') {
      if (privs.trim() !== 'USAGE') problems.push(`server-wide privileges on *.* (${shorten(privs)})`);
      continue;
    }
    if (/\.\*$/.test(target)) {
      const bad = DANGEROUS_SCHEMA_PRIVS.filter((p) => new RegExp(`(^|, )${p}(,|$| ON|\\()`).test(privs));
      if (bad.length) problems.push(`schema-level ${bad.join(', ')} on ${target}`);
    }
  }
  return [...new Set(problems)];
}

const shorten = (s) => (s.length > 80 ? `${s.slice(0, 77)}…` : s);
