// Start the app with the debugging port the e2e scripts connect to (T9.14).
// Run: npm run app:debug
// Set ANUKRI_DATA_DIR first to test on a copy of the data, not the real one.
import { spawn } from 'node:child_process';

const port = process.env.ANUKRI_DEBUG_PORT ?? '9223';
console.log(`Debugging port ${port}. Data: ${process.env.ANUKRI_DATA_DIR ?? 'the REAL app data'}`);
spawn('npx tauri dev', {
  shell: true,
  stdio: 'inherit',
  env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
}).on('exit', (code) => process.exit(code ?? 1));
