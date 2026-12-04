import { spawn } from 'child_process';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';

const PORT = 1420;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function isPortListening(port) {
  const tryHost = (host) =>
    new Promise((resolve) => {
      const sock = net.createConnection({ port, host });
      const done = (ok) => {
        sock.destroy();
        resolve(ok);
      };
      sock.setTimeout(350);
      sock.once('connect', () => done(true));
      sock.once('error', () => done(false));
      sock.once('timeout', () => done(false));
    });

  return Promise.all([tryHost('127.0.0.1'), tryHost('::1')]).then(
    ([v4, v6]) => v4 || v6
  );
}

async function main() {
  if (await isPortListening(PORT)) {
    console.log(
      `[pixy] Vite dev server is already running on http://localhost:${PORT} — reusing it.`
    );
    // Keep beforeDevCommand alive until Tauri shuts down
    const keepAlive = setInterval(() => {}, 60_000);
    const stop = () => {
      clearInterval(keepAlive);
      process.exit(0);
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    return;
  }

  const viteBin = path.join(rootDir, 'node_modules', 'vite', 'bin', 'vite.js');
  const child = spawn(process.execPath, [viteBin], {
    cwd: rootDir,
    stdio: 'inherit',
  });

  child.on('exit', (code) => {
    process.exit(code ?? 0);
  });

  const forward = (sig) => child.kill(sig);
  process.on('SIGINT', () => forward('SIGINT'));
  process.on('SIGTERM', () => forward('SIGTERM'));
}

main();
