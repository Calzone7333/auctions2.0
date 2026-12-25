// Starts Vitest from the project folder with an upper-case drive letter.
// On Windows, a working directory like c:\… (lower case, as VS Code terminals often use) makes Vitest load its
// own modules twice ("failed to find the current suite"). Passing the corrected cwd to a child process avoids it.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url)).replace(/^[a-z]:/, (d) => d.toUpperCase());
const cli = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url)).replace(/^[a-z]:/, (d) => d.toUpperCase());
const child = spawn(process.execPath, [cli, ...process.argv.slice(2)], { cwd: root, stdio: 'inherit' });
child.on('exit', (code, signal) => process.exit(signal ? 1 : code ?? 1));
