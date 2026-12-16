import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const root = process.cwd();
const relative = 'tv-player/assets/js/presentation-binding.js';
const target = path.join(root, relative);
const original = '    this.root.dataset.presentationContentId = item.id;';
const replacement = [
  '    // Heartbeat tv_devices.current_content_id references tv_content.id.',
  '    // The slideshow item.id identifies tv_playlist_items.id instead.',
  '    this.root.dataset.presentationContentId =',
  '      item.payload?.media_content_id ?? item.id;',
].join('\n');
const baselineSha = '9b32c3bd97bad3faabb62e2b7111e85708cffba4fa02738dca79082e8112ecca';
const normalize = s => s.replace(/\r\n/g, '\n');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
if (!fs.existsSync(target)) throw new Error(`STOP: ${relative} not found; run from repository root.`);
const previous = fs.readFileSync(target, 'utf8');
const normalized = normalize(previous);
if (normalized.includes(replacement)) {
  if (normalized.includes(original)) throw new Error('STOP: mixed original and patched code.');
  console.log('[SKIP] Heartbeat content-ID fix already present.');
  process.exit(0);
}
if (sha(normalized) !== baselineSha || !normalized.includes(original) || normalized.split(original).length !== 2) {
  throw new Error(`STOP: presentation-binding.js differs from verified C1C3 source (hash=${sha(normalized)}). No file changed.`);
}
const backupDir = path.join(root, 'audit-output/phase4fc1c4-heartbeat-fk-backup');
fs.mkdirSync(backupDir, { recursive: true });
const backupPath = path.join(backupDir, 'presentation-binding.js');
if (!fs.existsSync(backupPath)) fs.copyFileSync(target, backupPath);
const updated = normalized.replace(original, replacement);
fs.writeFileSync(target, previous.includes('\r\n') ? updated.replace(/\n/g, '\r\n') : updated);
console.log('[WRITE] tv-player/assets/js/presentation-binding.js');
console.log(`[BACKUP] ${path.relative(root,backupPath)}`);
console.log('[SCOPE] Player telemetry ID only. No Gateway, SQL, publisher, playlist, revision or command changed.');
