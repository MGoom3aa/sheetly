// Sheetly daily reminder. Runs from a GitHub Action: works out who is on duty today in every
// group and sends a web push to that student's saved subscription. No server, no database writes.
import webpush from 'web-push';

const FS = 'https://firestore.googleapis.com/v1/projects/triadplus-8476c/databases/(default)/documents/sheetGroups';
const VAPID_PUBLIC = process.env.VAPID_PUBLIC || '';
const VAPID_PRIVATE = process.env.VAPID_PRIVATE || '';
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'https://mgoom3aa.github.io/sheetly/';

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (y, m, d) => y + '-' + pad(m + 1) + '-' + pad(d);
function hashId(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return 'u' + h.toString(36);
}
const creditOf = (taken, missed) => taken + Math.floor(missed / 2);

function computeRounds(done, burnt, memberUids) {
  const days = Array.from(new Set([...Object.keys(done), ...Object.keys(burnt)]))
    .filter((d) => done[d] || burnt[d])
    .sort();
  const closed = [];
  let open = null;
  for (const day of days) {
    if (!open) open = { taken: {}, missed: {} };
    if (done[day]) open.taken[done[day]] = (open.taken[done[day]] || 0) + 1;
    else if (burnt[day]) open.missed[burnt[day]] = (open.missed[burnt[day]] || 0) + 1;
    const everyone =
      memberUids.length > 0 &&
      memberUids.every((u) => creditOf(open.taken[u] || 0, open.missed[u] || 0) > 0);
    if (everyone) {
      closed.push(open);
      open = null;
    }
  }
  return { closed, open };
}

function activeWeekSunday(y, m, d, dow, last) {
  const dt = new Date(Date.UTC(y, m, d));
  if (dow <= last) dt.setUTCDate(dt.getUTCDate() - dow);
  else dt.setUTCDate(dt.getUTCDate() + (7 - dow));
  return dt;
}

const strField = (f, k) => (f[k] && f[k].stringValue ? f[k].stringValue : '');
function mapField(f, k) {
  const v = f[k];
  if (!v || !v.mapValue || !v.mapValue.fields) return {};
  const out = {};
  for (const [kk, vv] of Object.entries(v.mapValue.fields)) out[kk] = vv.stringValue || '';
  return out;
}
function nestedMapField(f, k) {
  const v = f[k];
  if (!v || !v.mapValue || !v.mapValue.fields) return {};
  const out = {};
  for (const [day, dv] of Object.entries(v.mapValue.fields)) {
    out[day] = {};
    const inner = (dv && dv.mapValue && dv.mapValue.fields) || {};
    for (const [uid, uv] of Object.entries(inner)) out[day][uid] = uv.stringValue || '';
  }
  return out;
}

async function main() {
  if (!VAPID_PUBLIC || !VAPID_PRIVATE) {
    console.error('missing VAPID keys');
    process.exit(1);
  }
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE);

  // SHEETLY_TODAY=YYYY-MM-DD is for testing the job on a chosen day; the action never sets it.
  const forced = process.env.SHEETLY_TODAY || '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short',
  }).formatToParts(new Date());
  const get = (t) => (parts.find((p) => p.type === t) || {}).value;
  let y = Number(get('year'));
  let mo = Number(get('month')) - 1;
  let da = Number(get('day'));
  if (forced) {
    const p = forced.split('-').map(Number);
    y = p[0];
    mo = p[1] - 1;
    da = p[2];
  }
  const dow = new Date(Date.UTC(y, mo, da)).getUTCDay();
  const dowName = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dow];
  const today = dayKey(y, mo, da);
  console.log('cairo today', today, dowName);

  const list = await (await fetch(FS)).json();
  const docs = list.documents || [];
  const offset = dow;

  let sent = 0;
  for (const doc of docs) {
    const code = doc.name.split('/').pop();
    const f = doc.fields || {};
    let wd = strField(f, 'wd').split(',').filter((v) => v !== '').map(Number).filter((v) => v >= 0 && v <= 6);
    if (!wd.length) wd = [0, 1, 2, 3, 4];
    wd.sort();
    if (!wd.includes(dow)) {
      console.log(code, '-> not a sheet day');
      continue;
    }
    const sunday = activeWeekSunday(y, mo, da, dow, Math.max(...wd));
    const wIndex = Math.floor(sunday.getTime() / (7 * 24 * 60 * 60 * 1000));
    const membersMap = f.m && f.m.mapValue && f.m.mapValue.fields ? f.m.mapValue.fields : {};
    const members = Object.entries(membersMap).map(([uid, mv]) => {
      const mf = (mv.mapValue && mv.mapValue.fields) || {};
      return { uid, n: strField(mf, 'n'), s: strField(mf, 's'), j: strField(mf, 'j') };
    });
    if (!members.length) continue;
    const ordered = members.slice().sort((a, b) => (a.j < b.j ? -1 : a.j > b.j ? 1 : a.uid < b.uid ? -1 : 1));
    const done = mapField(f, 'd');
    const burnt = mapField(f, 'b');
    const overrides = mapField(f, 'o');
    const attendance = nestedMapField(f, 'a');
    const subs = mapField(f, 'ps');
    const cutoff = strField(f, 'ct');
    const round = computeRounds(done, burnt, ordered.map((m) => m.uid));
    const credit = (uid) => (round.open ? creditOf(round.open.taken[uid] || 0, round.open.missed[uid] || 0) : 0);
    const missed = (uid) => (round.open ? round.open.missed[uid] || 0 : 0);
    let barred = ordered.filter((m) => missed(m.uid) >= 2).map((m) => m.uid);
    if (barred.length >= ordered.length) barred = [];
    const isBarred = (uid) => barred.includes(uid);

    const pool = ordered.filter((m) => (attendance[today] || {})[m.uid] === 'in');
    const allowed = pool.filter((m) => !isBarred(m.uid));
    const drawPool = allowed.length ? allowed : pool;
    let draw = '';
    if (drawPool.length) {
      const min = Math.min(...drawPool.map((m) => credit(m.uid)));
      const tier = drawPool.filter((m) => credit(m.uid) === min).sort((a, b) => (a.uid < b.uid ? -1 : 1));
      const seed = parseInt(hashId('draw|' + today).slice(1), 36);
      draw = tier[seed % tier.length].uid;
    }
    const n = ordered.length;
    const weekCounts = {};
    let fallback = '';
    for (let day = 0; day <= offset; day++) {
      if (!wd.includes(day)) continue;
      let best = null;
      let bestKey = null;
      for (let i = 0; i < n; i++) {
        const m = ordered[i];
        if (isBarred(m.uid)) continue;
        const key = [credit(m.uid), weekCounts[m.uid] || 0, (i + wIndex) % n];
        if (!bestKey || key[0] < bestKey[0] || (key[0] === bestKey[0] && (key[1] < bestKey[1] || (key[1] === bestKey[1] && key[2] < bestKey[2])))) {
          best = m;
          bestKey = key;
        }
      }
      if (!best) break;
      if (day === offset) fallback = best.uid;
      weekCounts[best.uid] = (weekCounts[best.uid] || 0) + 1;
    }
    const ov = overrides[today];
    const assignee = done[today] || (ov ? (ov === '-' ? '' : ov) : draw || fallback || '');
    const who = ordered.find((m) => m.uid === assignee);
    console.log(code, '->', who ? who.n + ' (' + who.s + ')' : 'nobody', '| subscription:', subs[assignee] ? 'yes' : 'no');
    if (!assignee || done[today] === assignee) continue;
    const raw = subs[assignee];
    if (!raw) continue;
    let sub;
    try {
      sub = JSON.parse(raw);
    } catch (e) {
      console.log('  bad subscription json');
      continue;
    }
    const body = 'عليك شيت النهارده يا ' + (who ? who.n : '') + (cutoff ? ' — سلّم قبل ' + cutoff : '');
    try {
      await webpush.sendNotification(sub, JSON.stringify({ title: 'Sheetly', body, url: './' }));
      sent++;
      console.log('  push sent');
    } catch (e) {
      console.log('  push failed:', e.statusCode || e.message);
    }
  }
  console.log('done, sent', sent);
}

main().catch((e) => {
  console.error('notify failed:', e.message);
  process.exit(1);
});
