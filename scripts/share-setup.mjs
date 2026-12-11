/**
 * Prepares server/.env for sharing the backend with other machines on the
 * local network, and prints what to enter in their extension.
 *
 *   node scripts/share-setup.mjs
 *
 * A backend reachable from the network must have API_ACCESS_KEY (the server
 * refuses to start without one), so a random key is generated and written to
 * server/.env when none is set. An existing key is never changed.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';

const envPath = fileURLToPath(new URL('../server/.env', import.meta.url));
let text = readFileSync(envPath, 'utf8');

function read(name) {
  const match = text.match(new RegExp(`^${name}=(.*)$`, 'm'));
  return match ? match[1].trim() : '';
}

let key = read('API_ACCESS_KEY');
let created = false;
if (!key) {
  key = randomBytes(24).toString('hex');
  created = true;
  text = /^API_ACCESS_KEY=.*$/m.test(text)
    ? text.replace(/^API_ACCESS_KEY=.*$/m, `API_ACCESS_KEY=${key}`)
    : `${text.replace(/\s*$/, '')}\n\n# Required to share the backend on the network.\nAPI_ACCESS_KEY=${key}\n`;
  writeFileSync(envPath, text);
}

const port = read('PORT') || '9090';

/**
 * Real network adapters first. Hyper-V, WSL, VirtualBox, VMware and Docker
 * add adapters other computers cannot reach; VirtualBox's is named plainly
 * "Ethernet N" but always sits on 192.168.56.0/24.
 */
function rank(name, address) {
  if (/vethernet|virtual|vmware|vbox|hyper-v|wsl|docker|loopback/i.test(name)) return 2;
  if (address.startsWith('192.168.56.')) return 2;
  if (/wi-?fi|wlan|wireless/i.test(name)) return 0;
  return 1;
}

const addresses = Object.entries(networkInterfaces())
  .flatMap(([name, entries]) =>
    (entries ?? [])
      .filter((entry) => entry.family === 'IPv4' && !entry.internal)
      .map((entry) => ({ address: entry.address, rank: rank(name, entry.address) })),
  )
  .sort((a, b) => a.rank - b.rank)
  .map((entry) => entry.address);

const line = '  ------------------------------------------------------------------';
const url = addresses.length ? `http://${addresses[0]}:${port}` : null;
console.log(line);
console.log('   Sharing the backend on your network. On each other computer:');
console.log('');
if (url) {
  console.log('     1. Open this in Chrome, and run the file it downloads');
  console.log('        ("Keep" / "More info - Run anyway" if Windows asks):');
  console.log(`          ${url}/api/extension/updater`);
  console.log('        It installs the extension and shows how to load it.');
  console.log('     2. In the extension: Settings - Backend, enter the access key');
  console.log(`          ${key}`);
  console.log('        then "Save changes" and choose Allow when Chrome asks.');
  console.log(`        (Backend URL is filled in already: ${url})`);
  console.log('');
  console.log('   To update them later, rebuild here ("npm run build:extension");');
  console.log('   no restart needed. Their extension then offers "Download update"');
  console.log('   in its toolbar menu.');
} else {
  console.log('     (no network connection found)');
}
if (addresses.length > 1) {
  console.log('');
  console.log('   If that address does not connect, this computer also has:');
  console.log(`     ${addresses.slice(1).join(', ')}`);
}
if (created) {
  console.log('');
  console.log('   A new access key was saved in server\\.env. Enter it as');
  console.log('   "Backend access key" in your own extension too.');
}
console.log('');
console.log('   Anyone with this key can use the AI keys in server\\.env and read');
console.log('   the question history - share it only with people you trust.');
console.log(line);
