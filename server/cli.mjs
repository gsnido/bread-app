// cli.mjs — manage users from the VPS shell. There is no public sign-up.
//   node cli.mjs adduser <name>     create a user (asks for a password)
//   node cli.mjs passwd <name>      change a password and log out all devices
//   node cli.mjs logout-all <name>  revoke every token (e.g. lost phone)
//   node cli.mjs list               list users and their devices
import { createInterface } from 'node:readline';
import { db, hashPassword } from './db.mjs';

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(question)) process.stdout.write(s); };
    rl.question(question, (answer) => { rl.close(); process.stdout.write('\n'); resolve(answer); });
  });
}

async function askPassword() {
  const a = await askHidden('Password: ');
  const b = await askHidden('Repeat password: ');
  if (a !== b) throw new Error('Passwords do not match');
  if (a.length < 10) throw new Error('Use at least 10 characters');
  return a;
}

const [cmd, name] = process.argv.slice(2);
const user = name ? db.prepare('SELECT * FROM users WHERE username = ?').get(name) : undefined;

try {
  if (cmd === 'adduser' && name) {
    if (user) throw new Error(`User "${name}" already exists`);
    const hash = hashPassword(await askPassword());
    db.prepare('INSERT INTO users (username, pass_hash, created_at) VALUES (?, ?, ?)').run(name, hash, Date.now());
    console.log(`Created user "${name}".`);
  } else if (cmd === 'passwd' && name) {
    if (!user) throw new Error(`No user "${name}"`);
    const hash = hashPassword(await askPassword());
    db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(hash, user.id);
    db.prepare('DELETE FROM tokens WHERE user_id = ?').run(user.id);
    console.log(`Password changed; all devices of "${name}" must log in again.`);
  } else if (cmd === 'logout-all' && name) {
    if (!user) throw new Error(`No user "${name}"`);
    const { changes } = db.prepare('DELETE FROM tokens WHERE user_id = ?').run(user.id);
    console.log(`Revoked ${changes} token(s).`);
  } else if (cmd === 'list') {
    for (const u of db.prepare('SELECT * FROM users').all()) {
      const n = db.prepare('SELECT COUNT(*) AS n FROM records WHERE user_id = ? AND deleted = 0').get(u.id).n;
      console.log(`${u.username}: ${n} records`);
      for (const t of db.prepare('SELECT label, last_used FROM tokens WHERE user_id = ?').all(u.id)) {
        console.log(`   device "${t.label ?? '?'}", last seen ${new Date(t.last_used).toISOString()}`);
      }
    }
  } else {
    console.log('Usage: node cli.mjs adduser|passwd|logout-all <name>  |  node cli.mjs list');
    process.exitCode = 1;
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
