#!/usr/bin/env node
// Oblyx CLI — private AI from your terminal. No dependencies; Node 18+.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

const VERSION = '1.0.1';
const CONF_DIR = process.env.OBLYX_CONFIG_DIR || path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'oblyx');
const CONF_FILE = path.join(CONF_DIR, 'config.json');

// ── tiny styling (off when not a TTY or NO_COLOR is set) ──
const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const etty = process.stderr.isTTY && !process.env.NO_COLOR;
const paint = (on, code) => (s) => (on ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const c = { amber: paint(tty, '38;5;214'), dim: paint(tty, '2'), bold: paint(tty, '1'), red: paint(tty, '31'), green: paint(tty, '32'), violet: paint(tty, '38;5;141') };
const ce = { dim: paint(etty, '2'), red: paint(etty, '31'), amber: paint(etty, '38;5;214') };
const say = (...a) => process.stdout.write(a.join(' ') + '\n');
const note = (...a) => process.stderr.write(a.join(' ') + '\n');
const die = (msg, code = 1) => { note(ce.red('✖ ') + msg); process.exit(code); };

// ── config ──
function loadConf() { try { return JSON.parse(fs.readFileSync(CONF_FILE, 'utf8')); } catch { return {}; } }
function saveConf(conf) {
  fs.mkdirSync(CONF_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(CONF_FILE, JSON.stringify(conf, null, 2) + '\n', { mode: 0o600 });
  try { fs.chmodSync(CONF_FILE, 0o600); } catch {}
}
const conf = loadConf();
const BASE = (process.env.OBLYX_BASE_URL || conf.baseUrl || 'https://oblyx.app').replace(/\/+$/, '');
const KEY = () => process.env.OBLYX_API_KEY || conf.key || '';

// ── args ──
function parseArgs(argv) {
  const out = { _: [], flags: {} };
  const takes = new Set(['m', 'model', 's', 'system', 'o', 'out', 'kind', 'max-tokens', 'temperature', 't']);
  const alias = { m: 'model', s: 'system', o: 'out', t: 'temperature', h: 'help', v: 'version' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { out._.push(...argv.slice(i + 1)); break; }
    if (a.startsWith('--')) {
      let [k, v] = a.slice(2).split(/=(.*)/s);
      if (v === undefined && takes.has(k)) v = argv[++i];
      out.flags[alias[k] || k] = v === undefined ? true : v;
    } else if (/^-[a-z]$/i.test(a)) {
      const k = a[1];
      out.flags[alias[k] || k] = takes.has(k) ? argv[++i] : true;
    } else out._.push(a);
  }
  return out;
}

// ── http ──
async function api(p, opts = {}, { auth = true } = {}) {
  const headers = { 'Content-Type': 'application/json', 'User-Agent': `oblyx-cli/${VERSION}`, ...(opts.headers || {}) };
  if (auth) {
    const k = KEY();
    if (!k) die(`Not logged in. Run ${c.bold('oblyx login')} (get a key at ${BASE}/chat?keys=1).`);
    headers.Authorization = `Bearer ${k}`;
  }
  let r;
  try { r = await fetch(BASE + p, { ...opts, headers }); }
  catch (e) { die(`Could not reach ${BASE} (${e.cause?.code || e.message}).`); }
  if (!r.ok) {
    let msg = `HTTP ${r.status}`;
    try { const j = await r.json(); msg = j.error?.message || j.error || msg; } catch {}
    if (r.status === 401) msg += ` — run ${c.bold('oblyx login')} with a valid key.`;
    if (r.status === 402) msg += ` — top up at ${BASE}/chat`;
    die(msg, r.status === 402 ? 2 : 1);
  }
  return r;
}
const money = (v, d = 4) => '$' + Number(v || 0).toFixed(d);

async function readStdin() {
  if (process.stdin.isTTY) return '';
  const chunks = [];
  for await (const ch of process.stdin) chunks.push(ch);
  return Buffer.concat(chunks).toString('utf8');
}

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr, terminal: true });
    if (hidden) {
      const write = rl._writeToOutput.bind(rl);
      rl._writeToOutput = (s) => write(s.startsWith(question) ? s : s.replace(/[^\r\n]/g, '•'));
    }
    rl.question(question, (a) => { rl.close(); if (hidden) process.stderr.write('\n'); resolve(a.trim()); });
  });
}

// ── models ──
let modelCache;
async function models() {
  if (!modelCache) modelCache = (await (await api('/v1/models', {}, { auth: false })).json()).data || [];
  return modelCache;
}
async function pickModel(kind, wanted) {
  const list = await models();
  const pool = list.filter((m) => (m.kind || 'text') === kind);
  if (wanted) {
    const hit = list.find((m) => m.id === wanted) || pool.find((m) => m.id.endsWith('/' + wanted) || m.id.includes(wanted));
    if (!hit) die(`Unknown model "${wanted}". See ${c.bold('oblyx models')}.`);
    return hit.id;
  }
  const saved = kind === 'image' ? conf.imageModel : conf.model;
  if (saved && pool.find((m) => m.id === saved)) return saved;
  const pick = kind === 'text' ? pool.find((m) => /haiku|flash|mini/i.test(m.id)) || pool[0] : pool[0];
  if (!pick) die(`No ${kind} models are available right now.`);
  return pick.id;
}

// ── chat (streaming) ──
async function complete(messages, { model, flags, print = true }) {
  const body = { model, messages, stream: !flags['no-stream'], oblyx_receipt: true };
  if (flags['max-tokens']) body.max_tokens = Number(flags['max-tokens']);
  if (flags.temperature) body.temperature = Number(flags.temperature);
  const r = await api('/v1/chat/completions', { method: 'POST', body: JSON.stringify(body) });
  let text = '', receipt = null;
  if (!body.stream) {
    const j = await r.json();
    text = j.choices?.[0]?.message?.content || '';
    receipt = j.oblyx_receipt;
    if (print) process.stdout.write(text + (text.endsWith('\n') ? '' : '\n'));
    return { text, receipt };
  }
  const dec = new TextDecoder(); let buf = '';
  for await (const chunk of r.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') continue;
      let o; try { o = JSON.parse(data); } catch { continue; }
      if (o.oblyx_receipt) { receipt = o.oblyx_receipt; continue; }
      if (o.error) die(o.error.message || 'Stream error');
      const d = o.choices?.[0]?.delta?.content;
      if (d) { text += d; if (print) process.stdout.write(d); }
    }
  }
  if (print && !text.endsWith('\n')) process.stdout.write('\n');
  return { text, receipt };
}
function showReceipt(r, flags) {
  if (!r || flags.quiet || flags.q) return;
  note(ce.dim(`▪ ${r.model} · ${r.prompt_tokens} in / ${r.completion_tokens} out · ${money(r.charged_usd, 5)} · balance ${money(r.balance_usd, 2)}`));
}

// ── commands ──
const cmds = {
  async login(args) {
    let key = args._[0] || process.env.OBLYX_API_KEY;
    if (!key) {
      note(`Get a key at ${ce.amber(BASE + '/chat?keys=1')} (Menu → API keys).`);
      key = await ask('Paste your Oblyx API key: ', { hidden: true });
    }
    if (!/^(oblyx|veilo)_/.test(key)) die('That does not look like an Oblyx key (it starts with oblyx_).');
    const r = await fetch(BASE + '/v1/balance', { headers: { Authorization: `Bearer ${key}` } }).catch(() => null);
    if (!r) die(`Could not reach ${BASE}.`);
    if (r.status === 401) die('That key was rejected.');
    const j = await r.json();
    saveConf({ ...conf, key });
    say(c.green('✔') + ` Logged in as ${c.bold(short(j.address))} · balance ${c.amber(money(j.balance_usd, 2))}`);
    note(ce.dim(`Key saved to ${CONF_FILE}`));
  },
  async logout() {
    const { key, ...rest } = conf; saveConf(rest);
    say(c.green('✔') + ' Logged out. Revoke the key in Oblyx Chat → API keys if you no longer need it.');
  },
  async balance(args) {
    const j = await (await api('/v1/balance')).json();
    if (args.flags.json) return say(JSON.stringify(j));
    say(`${c.amber(money(j.balance_usd, 2))}  ${c.dim(short(j.address))}`);
  },
  async models(args) {
    const kind = args.flags.kind;
    let list = await models();
    if (kind) list = list.filter((m) => (m.kind || 'text') === kind);
    if (args.flags.json) return say(JSON.stringify(list, null, 2));
    const def = { text: conf.model, image: conf.imageModel };
    const w = Math.min(46, Math.max(...list.map((m) => m.id.length)));
    for (const m of list) {
      const k = m.kind || 'text';
      const mark = def[k] === m.id ? c.amber('●') : ' ';
      say(`${mark} ${m.id.padEnd(w)}  ${c.dim(k.padEnd(5))} ${m.sealed ? c.violet('sealed ') : ''}${c.dim(m.name || '')}`);
    }
    note(ce.dim(`\n${list.length} models · set a default with: oblyx use <model>`));
  },
  async use(args) {
    const want = args._[0];
    if (!want) die('Usage: oblyx use <model>');
    const list = await models();
    const m = list.find((x) => x.id === want) || list.find((x) => x.id.endsWith('/' + want) || x.id.includes(want));
    if (!m) die(`Unknown model "${want}".`);
    if (!['text', 'image'].includes(m.kind || 'text')) die('Only chat and image models can be defaults in the CLI.');
    saveConf({ ...conf, [(m.kind || 'text') === 'image' ? 'imageModel' : 'model']: m.id });
    say(c.green('✔') + ` Default ${(m.kind || 'text') === 'image' ? 'image' : 'chat'} model: ${c.bold(m.id)}`);
  },
  async ask(args) {
    const stdin = await readStdin();
    const q = args._.join(' ').trim();
    if (!q && !stdin.trim()) die('Usage: oblyx "your question"   (or pipe text in: cat file | oblyx "summarize")');
    const content = stdin.trim() ? (q ? `${q}\n\n"""\n${stdin.trim()}\n"""` : stdin.trim()) : q;
    const model = await pickModel('text', args.flags.model);
    const messages = [];
    if (args.flags.system) messages.push({ role: 'system', content: String(args.flags.system) });
    messages.push({ role: 'user', content });
    const { receipt } = await complete(messages, { model, flags: args.flags });
    showReceipt(receipt, args.flags);
  },
  async chat(args) {
    if (!process.stdin.isTTY) return cmds.ask(args);
    let model = await pickModel('text', args.flags.model);
    let history = args.flags.system ? [{ role: 'system', content: String(args.flags.system) }] : [];
    let spent = 0;
    note(`${ce.amber('oblyx chat')} ${ce.dim(`· ${model} · /model <id> · /clear · /exit`)}`);
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true, historySize: 200 });
    const prompt = () => rl.setPrompt(c.amber('› ')) || rl.prompt();
    prompt();
    for await (const line of rl) {
      const t = line.trim();
      if (!t) { prompt(); continue; }
      if (t === '/exit' || t === '/quit') break;
      if (t === '/clear') { history = history.filter((m) => m.role === 'system'); note(ce.dim('Conversation cleared.')); prompt(); continue; }
      if (t.startsWith('/model')) {
        const want = t.split(/\s+/)[1];
        if (want) { try { model = await pickModel('text', want); } catch {} }
        note(ce.dim(`Model: ${model}`)); prompt(); continue;
      }
      history.push({ role: 'user', content: t });
      rl.pause();
      const { text, receipt } = await complete(history.slice(-24), { model, flags: args.flags });
      history.push({ role: 'assistant', content: text });
      if (receipt) spent += Number(receipt.charged_usd || 0);
      showReceipt(receipt, args.flags);
      rl.resume(); prompt();
    }
    rl.close();
    note(ce.dim(`Session cost ${money(spent, 4)}. Nothing was stored.`));
  },
  async image(args) {
    const q = args._.join(' ').trim() || (await readStdin()).trim();
    if (!q) die('Usage: oblyx image "a pixel-art fox at night" [-o fox.png]');
    const model = await pickModel('image', args.flags.model);
    if (etty) note(ce.dim(`Generating with ${model}…`));
    const r = await api('/v1/chat/completions', { method: 'POST', body: JSON.stringify({ model, messages: [{ role: 'user', content: q }], oblyx_receipt: true }) });
    const j = await r.json();
    const imgs = j.choices?.[0]?.message?.images || [];
    if (!imgs.length) die(j.choices?.[0]?.message?.content || 'The model returned no image.');
    const outs = [];
    imgs.forEach((im, i) => {
      const url = im.image_url?.url || im.url || '';
      const m = url.match(/^data:image\/(\w+);base64,(.+)$/s);
      if (!m) return;
      const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
      let file = args.flags.out ? String(args.flags.out) : `oblyx-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.${ext}`;
      if (imgs.length > 1) file = file.replace(/(\.\w+)?$/, `-${i + 1}$1`);
      fs.writeFileSync(file, Buffer.from(m[2], 'base64'));
      outs.push(file);
    });
    for (const f of outs) say(c.green('✔') + ' ' + path.resolve(f));
    showReceipt(j.oblyx_receipt, args.flags);
  },
  help() {
    say(`${c.amber('oblyx')} ${c.dim('v' + VERSION)} — private AI from your terminal

${c.bold('Usage')}
  oblyx "question"              Ask once, answer streams back
  cat notes.md | oblyx "summarize"   Pipe text in as context
  oblyx chat                    Interactive chat (/model, /clear, /exit)
  oblyx image "prompt" [-o f.png]    Generate an image and save it
  oblyx models [--kind text|image|video|music]
  oblyx use <model>             Set your default chat or image model
  oblyx balance                 Show your balance
  oblyx login [key] | logout

${c.bold('Options')}
  -m, --model <id>     Model for this call
  -s, --system <text>  System prompt
  --max-tokens <n>     Cap the reply length
  --no-stream          Wait for the full answer
  -q, --quiet          Hide the cost line
  --json               JSON output (models, balance)

${c.bold('Environment')}
  OBLYX_API_KEY   use this key instead of the saved one
  OBLYX_BASE_URL  server (default https://oblyx.app)

Keys: ${BASE}/chat?keys=1 · Docs: ${BASE}/docs.html`);
  },
};
const short = (a = '') => (a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);

// ── main ──
const args = parseArgs(process.argv.slice(2));
if (args.flags.version) { say(VERSION); process.exit(0); }
const first = args._[0];
let run;
if (args.flags.help || first === 'help') run = cmds.help;
else if (first && Object.hasOwn(cmds, first) && first !== 'help') { args._.shift(); run = cmds[first]; }
else if (!first && process.stdin.isTTY) run = cmds.chat;
else run = cmds.ask;
process.on('SIGINT', () => { process.stdout.write(tty ? '\x1b[0m\n' : '\n'); process.exit(130); });
Promise.resolve(run(args)).catch((e) => die(e?.message || String(e)));
