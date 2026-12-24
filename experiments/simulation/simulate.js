/**
 * SIMULATED two-week use of the login by 20 virtual users. This is NOT a user pilot (Problem 20):
 * no person took part, and the habits below are ASSUMPTIONS, not measurements. The logins themselves
 * are real: every one goes over HTTP through the real API (scoring, codes, authenticator, ledger).
 *
 *   node simulate.js --pattern typical --seed 1 --profile carma     one run -> out/runs/*.csv
 *   python summarise.py                                             all runs -> out/simulation_summary.txt
 *
 * patterns: steady | typical | mobile      profiles: carma | v3 (baseline B2) | static (baseline B1)
 * The same pattern and seed give exactly the same logins under every profile.
 */
const START = Date.UTC(2027, 0, 4, 0, 0); // Monday 4 January 2027, 05:30 in the hospital's time zone
const DAYS = 14;
const DAY = 86400e3;

/* ------------------------------------------------------------------ assumptions about people */
const USERS = { patient: 10, doctor: 5, insurance_agent: 3, admin: 2 };
// Logins per weekday / weekend day; usual place (the rest is at home); login hours (hospital time), as [from, to, weight]
const HABITS = {
  patient: { weekday: 0.5, weekend: 0.5, work: 0, hours: [[7, 9, 2], [9, 20, 6], [20, 24, 3]] },
  doctor: { weekday: 2, weekend: 0.8, work: 0.7, hours: [[7, 8, 1], [8, 20, 7], [20, 24, 2]] },
  insurance_agent: { weekday: 1.5, weekend: 0.1, work: 0.85, hours: [[9, 19, 9], [19, 22, 1]] },
  admin: { weekday: 1.5, weekend: 0.3, work: 0.8, hours: [[8, 20, 9], [20, 23, 1]] },
};
const PATTERNS = {
  //         shares location  away from the usual places  device not used before  VPN on  password mistyped  phone not at hand
  steady: { share: 0.9, away: 0.05, newDevice: 0.01, vpn: 0.0, mistype: 0.03, noPhone: 0.01 },
  typical: { share: 0.7, away: 0.15, newDevice: 0.02, vpn: 0.02, mistype: 0.05, noPhone: 0.03 },
  mobile: { share: 0.5, away: 0.3, newDevice: 0.05, vpn: 0.05, mistype: 0.08, noPhone: 0.05 },
};
// How well the internet address agrees with the shared position [near, same region, far]: fixed per place
const AGREE = { fixed: [0.75, 0.2, 0.05], away: [0.5, 0.35, 0.15] };
// Ward and office computers are desktops: they never share a position.
// At high risk without the phone, a doctor gives an emergency reason; everybody else gives up ("blocked").

/* ------------------------------------------------------------------ virtual clock */
const RealDate = Date;
let offset = 0;
const realNow = RealDate.now.bind(RealDate); // kept apart: some libraries reassign Date.now
const now = () => realNow() + offset;
global.Date = new Proxy(RealDate, {
  construct: (T, a) => (a.length ? new T(...a) : new T(now())),
  apply: (T) => new T(now()).toString(),
  get: (T, k) => (k === 'now' ? now : Reflect.get(T, k)),
});
RealDate.prototype.constructor = global.Date; // libraries compare value.constructor with Date
const setClock = (t) => { offset = t - realNow(); };

const path = require('path');
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(`--${k}`); return i > -1 ? argv[i + 1] : d; };
const [patternName, seed, profile] = [opt('pattern', 'typical'), Number(opt('seed', 1)), opt('profile', 'carma')];
const worker = opt('worker', '0');
process.env.EXPERIMENT_MONGODB_URI = `mongodb://127.0.0.1:27017/medichain_simulation_${worker}`;
process.env.EXPERIMENT_REDIS_DB = String(8 + Number(worker)); // 8..12: not used by the app, the tests or the other experiments
const h = require('../live/harness');

/* small seeded random generator (mulberry32) */
let state = (seed * 7919 + patternName.length * 104729 + patternName.charCodeAt(0)) >>> 0;
function rnd() { state = (state + 0x6D2B79F5) >>> 0; let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const pick = (weights) => { let r = rnd() * weights.reduce((a, b) => a + b, 0); for (let i = 0; i < weights.length; i += 1) { r -= weights[i]; if (r < 0) return i; } return weights.length - 1; };
const poisson = (mean) => { const L = Math.exp(-mean); let k = 0; let p = rnd(); while (p > L) { k += 1; p *= rnd(); } return k; };
const BANDS = ['near', 'mid', 'far'];
const UA = { pc: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36', phone: 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36', other: 'Mozilla/5.0 (Windows NT 10.0) Gecko/20100101 Firefox/133.0' };
const HOSPITAL = '49.207.0';

/** The whole fortnight, decided before the first login, so every profile sees identical logins. */
function plan() {
  const P = PATTERNS[patternName];
  let net = 1;
  const newNet = () => { net += 1; return net < 256 ? `49.207.${net}` : `49.206.${net - 256}`; };
  const people = [];
  for (const [role, n] of Object.entries(USERS)) {
    for (let i = 0; i < n; i += 1) {
      const share = rnd() < P.share;
      people.push({ role, share, home: { net: newNet(), band: BANDS[pick(AGREE.fixed)] }, office: role === 'insurance_agent' ? newNet() : HOSPITAL });
    }
  }
  const events = [];
  people.forEach((u, user) => {
    const H = HABITS[u.role];
    for (let d = 0; d < DAYS; d += 1) {
      const weekend = d % 7 >= 5;
      for (let k = poisson(weekend ? H.weekend : H.weekday); k > 0; k -= 1) {
        const [from, to] = H.hours[pick(H.hours.map((x) => x[2]))];
        const at = START + d * DAY + ((from + rnd() * (to - from)) - 5.5) * 3600e3;
        const away = rnd() < P.away;
        const work = !away && rnd() < H.work;
        const e = { user, at, place: away ? 'away' : work ? 'work' : 'home' };
        if (work) Object.assign(e, { ip: `${u.office}.${10 + user}`, band: 'unknown', device: 'work', ua: UA.pc });
        else if (away) Object.assign(e, { ip: `${newNet()}.10`, band: u.share ? BANDS[pick(AGREE.away)] : 'unknown', device: 'own', ua: UA.phone });
        else Object.assign(e, { ip: `${u.home.net}.10`, band: u.share ? u.home.band : 'unknown', device: 'own', ua: UA.phone });
        const draws = [rnd(), rnd(), rnd(), rnd(), rnd()];
        if (draws[0] < P.newDevice) Object.assign(e, { device: `new${events.length}`, ua: UA.other });
        if (draws[1] < P.vpn && !work) { e.ip = '81.2.69.142'; e.vpn = true; e.band = u.share ? 'far' : 'unknown'; }
        e.wrong = draws[2] < P.mistype ? (draws[3] < P.mistype ? 2 : 1) : 0;
        e.noPhone = draws[4] < P.noPhone;
        events.push(e);
      }
    }
  });
  events.sort((a, b) => a.at - b.at);
  for (let i = 1; i < events.length; i += 1) if (events[i].at < events[i - 1].at + 60e3) events[i].at = events[i - 1].at + 60e3;
  return { people, events };
}

async function main() {
  const { people, events } = plan();
  setClock(START - DAY / 2);
  await h.start();
  const { api } = h;
  Object.assign(api.config.context, { hospitalNetworks: [`${HOSPITAL}.0/24`], profile });
  const pts = profile === 'v3' ? api.config.REFERENCE_POINTS : api.config.context.points;
  for (const u of people) { // set-up day: first sign-in at the usual place, authenticator set up
    u.doc = await h.createUser(u.role);
    const w = HABITS[u.role].work > 0;
    const first = await h.firstLogin(u.doc, { ip: `${w ? u.office : u.home.net}.${w ? 10 + people.indexOf(u) : 10}`, ua: w ? UA.pc : UA.phone });
    u.cookies = { [w ? 'work' : 'own']: first.cookies.filter((c) => c.startsWith('mcDevice=')) };
    u.secret = await h.enrolTotp(u.doc._id);
    u.nets = [w ? u.office : u.home.net]; // the API remembers the 10 networks used last ...
    u.devices = [w ? 'work' : 'own']; // ... and the 5 devices added last
  }
  const rows = [];
  let mismatches = 0;
  for (const e of events) {
    setClock(e.at);
    const u = people[e.user];
    await api.redis.del(`otp:attempts:${u.doc.email}`); // Redis counts real minutes, the simulation virtual ones
    const known = u.devices.includes(e.device);
    const send = (password) => h.http('POST', '/api/auth/login/dynamic', { ip: e.ip, ua: e.ua, cookies: u.cookies[e.device] || [],
      body: { email: u.doc.email, password, context: { gps: e.vpn && u.share ? h.gpsFor(`${u.home.net}.10`, 'near') : h.gpsFor(e.ip, e.band) } } });
    const before = u.failures || 0; // failures left over from an earlier sign-in that was given up
    for (let i = 0; i < e.wrong; i += 1) await send('Wr0ng!Password');
    const res = await send(h.PASSWORD);
    const a = res.body?.data?.assessment;
    if (res.status !== 200 || !a) throw new Error(`login ${rows.length}: ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
    // the API's score must equal the published formula for this context
    const net = e.ip.split('.').slice(0, 3).join('.');
    const hour = api.contextService.localHour(new RealDate(e.at));
    const expected = Math.max(0, pts.location[e.band] + pts.device[known ? 'trusted' : 'new'] + pts.time[hour >= 8 && hour < 20 ? 'duty' : 'off']
      + pts.network[net === HOSPITAL ? 'hospital' : u.nets.includes(net) ? 'known' : 'new'] - Math.min(pts.penalty.max, pts.penalty.perFailure * (before + e.wrong)));
    if (expected !== a.score) { mismatches += 1; console.log(`score differs: expected ${expected}, API ${a.score}: ${JSON.stringify({ role: u.role, band: e.band, known, net, wrong: e.wrong, before, api: Object.fromEntries(Object.entries(a.breakdown).map(([k, v]) => [k, v.category])) })}`); }
    let outcome = 'password_only';
    let done = res;
    if (res.body.data.mode === 'challenge') {
      const body = { challengeId: res.body.data.challengeId, otp: h.codes.get(u.doc.email) };
      outcome = 'email_code';
      if (res.body.data.totpRequired) {
        if (!e.noPhone) { body.totp = api.totpService.codeAt(u.secret); outcome = 'authenticator'; }
        else if (u.role === 'doctor') { body.emergencyReason = 'Simulated: phone not at hand, patient needs care'; outcome = 'emergency'; }
        else outcome = 'blocked';
      }
      if (outcome !== 'blocked') {
        done = await h.http('POST', '/api/auth/login/challenge', { ip: e.ip, ua: e.ua, cookies: u.cookies[e.device] || [], body });
        if (done.status !== 200) throw new Error(`challenge ${rows.length} (${outcome}): ${done.status} ${JSON.stringify(done.body).slice(0, 200)}`);
      }
    }
    u.failures = outcome === 'blocked' ? before + e.wrong : 0;
    if (!['blocked', 'emergency'].includes(outcome)) {
      u.nets = [...u.nets.filter((n) => n !== net), net].slice(-10);
      const c = done.cookies.filter((x) => x.startsWith('mcDevice='));
      if (c.length) u.cookies[e.device] = c;
      if (!known) u.devices = [...u.devices.filter((x) => x !== e.device), e.device].slice(-5);
    }
    rows.push({ simulated: 'yes', pattern: patternName, seed, profile, user: `V${String(e.user + 1).padStart(2, '0')}`, role: u.role, day: Math.floor((e.at + 5.5 * 3600e3 - START) / DAY) + 1, hour,
      place: e.place, shares_location: u.share ? 'yes' : 'no', location: e.band, device: known ? 'trusted' : 'new', vpn: e.vpn ? 'yes' : 'no', wrong_passwords: e.wrong, score: a.score, risk: a.risk, outcome });
  }
  // independent check: the ledger must hold exactly the completed sign-ins, and still be valid
  const allowed = await api.LedgerEntry.countDocuments({ chain: 'access', entityType: 'login_context', action: 'ALLOW' });
  const completed = rows.filter((r) => r.outcome !== 'blocked').length;
  const chain = await api.ledgerService.verifyChain('access');
  h.writeCsv(path.join(__dirname, 'out', 'runs', `${patternName}_${profile}_${seed}.csv`), rows);
  console.log(`${patternName} ${profile} seed ${seed}: ${rows.length} logins, ${completed} completed, ledger ${allowed}, chain valid ${chain.valid}, score mismatches ${mismatches}`);
  if (allowed !== completed || !chain.valid || mismatches) process.exitCode = 1;
  await api.mongoose.connection.db.dropDatabase();
  await api.redis.flushDb();
  process.exit(process.exitCode || 0); // closing the server would wait for keep-alive connections
}
main().catch(async (e) => { console.error('FAILED', e.stack); process.exit(1); });
