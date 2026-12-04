// Shared day-holder rule for Sheetly.
// The page (index.html) and the daily job (notify.mjs) must decide the same student.
// index.html is a single bundled file, so this module mirrors the page's rule exactly;
// fixtures.mjs and crosscheck.mjs pin the two together on the same data.

export const creditOf = (taken, missed) => taken + Math.floor(missed / 2);

// Rounds: every recorded day (done or burnt) in order; a round closes when every member
// has credit > 0. Mirrors Ch() in index.html.
export function computeRounds(done, burnt, memberUids) {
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

// Days a member has taken a sheet anywhere in the term: done, burnt, or a manual override.
// Mirrors tcnt() in index.html.
export function termCount(uid, { done, burnt, overrides }) {
  let c = 0;
  for (const k in done) if (done[k] === uid) c++;
  for (const k in burnt) if (burnt[k] === uid) c++;
  for (const k in overrides) if (overrides[k] === uid) c++;
  return c;
}

// Who gets the sheet on `today`. Mirrors mp() in index.html:
//   1. candidates are only members marked attending that day;
//   2. barred members (missed twice this round) drop out unless everyone is barred;
//   3. tiers: never took in the term + wants this day's system, never took + any,
//      took before + wants this system, took before + any;
//   4. inside a tier: fewest credit this round (taken + floor(missed/2)), then the
//      deterministic per-day draw over uids sorted ascending.
// Returns '' when nobody is marked attending (the caller then uses the week plan).
export function pickHolder({ members, attendance, done, burnt, overrides, today, system, seed }) {
  const uids = members.map((m) => m.uid);
  const round = computeRounds(done, burnt, uids);
  const credit = (uid) => (round.open ? creditOf(round.open.taken[uid] || 0, round.open.missed[uid] || 0) : 0);
  const missed = (uid) => (round.open ? round.open.missed[uid] || 0 : 0);

  let barred = members.filter((m) => missed(m.uid) >= 2).map((m) => m.uid);
  if (barred.length >= members.length) barred = [];
  const isBarred = (uid) => barred.includes(uid);

  const pool = members.filter((m) => (attendance[today] || {})[m.uid] === 'in');
  const allowed = pool.filter((m) => !isBarred(m.uid));
  const drawPool = allowed.length ? allowed : pool;
  if (!drawPool.length) return '';

  const wants = (m) => (m.p && m.p === system ? 0 : 1);
  const took = (m) => (termCount(m.uid, { done, burnt, overrides }) > 0 ? 1 : 0);
  const best = Math.min(...drawPool.map((m) => took(m) * 2 + wants(m)));
  const tierGroup = drawPool.filter((m) => took(m) * 2 + wants(m) === best);

  const min = Math.min(...tierGroup.map((m) => credit(m.uid)));
  const tier = tierGroup.filter((m) => credit(m.uid) === min).sort((a, b) => (a.uid < b.uid ? -1 : 1));
  const s = seed === undefined ? 0 : seed;
  return tier[s % tier.length].uid;
}

// The timetable is authored inside index.html. Parse it from that source so the job and
// the page read the same data.
export function parseTimetable(src) {
  const grab = (name) => {
    const m = String(src || '').match(new RegExp(name + '=\\{[^}]*\\}'));
    if (!m) return {};
    try {
      return JSON.parse(m[0].slice(name.length + 1));
    } catch (e) {
      return {};
    }
  };
  return { SYS: grab('SYS'), LBL: grab('LBL'), OFFD: grab('OFFD') };
}

// Who the day belongs to, including the two cases the picker does not cover: a day already
// marked done, and a manual override. Mirrors wn() in index.html.
export function resolveAssignee({ done, override, picked, fallback, today }) {
  const marked = (done || {})[today] || '';
  if (marked) return marked;
  if (override !== undefined && override !== null) return override === '-' ? '' : override;
  return picked || fallback || '';
}
