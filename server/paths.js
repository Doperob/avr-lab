// Path helpers: "~", Windows paths when running inside WSL (C:\Users\me\repo -> /mnt/c/Users/me/repo).
import fs from 'node:fs';
import os from 'node:os';

export function isWSL() {
  if (process.env.AVRLAB_FORCE_WSL === '1') return true;
  if (process.env.WSL_DISTRO_NAME) return true;
  try { return /microsoft/i.test(fs.readFileSync('/proc/version', 'utf8')); } catch { return false; }
}
export function toLocalPath(input) {
  let p = String(input || '').trim().replace(/^"(.*)"$/, '$1');
  if (/^~(?=$|[\\/])/.test(p)) p = os.homedir() + p.slice(1);
  let m = /^([A-Za-z]):[\\/]*(.*)$/.exec(p);                         // C:\Users\me\repo
  if (m && isWSL()) return `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, '/')}`.replace(/\/+$/, '') || '/';
  m = /^\\\\wsl(?:\.localhost|\$)\\[^\\]+\\(.*)$/i.exec(p);            // \\wsl$\Ubuntu\home\me\repo
  if (m && isWSL()) return '/' + m[1].replace(/\\/g, '/');
  return p;
}
