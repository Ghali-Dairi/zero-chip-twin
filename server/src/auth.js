// Authentification HMI : comptes à rôles (operateur < ingenieur < admin), mots de passe scrypt, jeton de session en cookie HttpOnly.
import fs from 'node:fs';
import path from 'node:path';
import { scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';

export const ROLES = { operateur: 1, ingenieur: 2, admin: 3 };
const hash = (pw, salt = randomBytes(16).toString('hex')) => `${salt}:${scryptSync(pw, salt, 32).toString('hex')}`;
const check = (pw, stored) => { const [salt, h] = stored.split(':'); const a = Buffer.from(h, 'hex'), b = scryptSync(pw, salt, 32); return a.length === b.length && timingSafeEqual(a, b); };

export class Auth {
  constructor(file) {
    this.file = file; this.sessions = new Map();
    if (!fs.existsSync(file)) {
      // Premier démarrage : comptes de démonstration. À changer avant toute mise en service (docs/DEPLOIEMENT.md).
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const users = { operateur: { role: 'operateur', pw: hash('op2026') }, ingenieur: { role: 'ingenieur', pw: hash('ing2026') }, admin: { role: 'admin', pw: hash('admin2026') } };
      fs.writeFileSync(file, JSON.stringify(users, null, 2), { mode: 0o600 });
      console.warn('[auth] comptes de démonstration créés (operateur/op2026, ingenieur/ing2026, admin/admin2026) : changez-les en production.');
    }
    this.users = JSON.parse(fs.readFileSync(file, 'utf8'));
  }
  login(user, pw) {
    const u = this.users[user]; if (!u || !check(pw || '', u.pw)) return null;
    const token = randomBytes(24).toString('hex');
    this.sessions.set(token, { user, role: u.role, exp: Date.now() + 12 * 3600e3 });
    return { token, user, role: u.role };
  }
  logout(token) { this.sessions.delete(token); }
  session(req) {
    const m = /(?:^|;\s*)hmi=([a-f0-9]+)/.exec(req.headers.cookie || ''); if (!m) return null;
    const s = this.sessions.get(m[1]); if (!s || s.exp < Date.now()) { this.sessions.delete(m[1]); return null; }
    return { ...s, token: m[1] };
  }
  can(s, role) { return !!s && ROLES[s.role] >= ROLES[role]; }
  setPassword(user, pw) { if (!this.users[user]) return false; this.users[user].pw = hash(pw); fs.writeFileSync(this.file, JSON.stringify(this.users, null, 2), { mode: 0o600 }); return true; }
}
