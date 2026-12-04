// Read-only checks for the day-holder rule. No network, no pushes, no real group.
import fs from 'node:fs';
import assert from 'node:assert';
import { pickHolder, resolveAssignee, parseTimetable, termCount } from './select.mjs';

const members = [
  { uid: 'u-a', n: 'A', p: 'Chest' }, // never took, wants today's system
  { uid: 'u-b', n: 'B', p: '' },      // never took, any
  { uid: 'u-c', n: 'C', p: 'Chest' }, // took before, wants today's system
  { uid: 'u-d', n: 'D', p: '' },      // took before, any
];
const done = { '2026-11-15': 'u-c', '2026-11-16': 'u-d' };
const burnt = {};
const overrides = {};
const today = '2026-12-06';
const system = 'Chest';
const seed = parseInt('u123'.slice(1), 36);
const all = (uids) => ({ '2026-12-06': Object.fromEntries(uids.map((u) => [u, 'in'])) });

const run = (uids) => pickHolder({ members, attendance: all(uids), done, burnt, overrides, today, system, seed });
const results = [];
const check = (name, got, want) => {
  results.push([name, got, want, got === want ? 'PASS' : 'FAIL']);
  assert.strictEqual(got, want, name + ': got ' + got + ' want ' + want);
};

check('tier 1: never took + wants system', run(['u-a', 'u-b', 'u-c', 'u-d']), 'u-a');
check('tier 2: never took + any', run(['u-b', 'u-c', 'u-d']), 'u-b');
check('tier 3: took before + wants system', run(['u-c', 'u-d']), 'u-c');
check('tier 4: took before + any', run(['u-d']), 'u-d');
check('nobody attending', run([]), '');

// fairness inside a tier: fewest this round wins, before the draw
const doneFair = { '2026-11-15': 'u-c', '2026-11-16': 'u-d', '2026-11-17': 'u-b' };
const fairPick = pickHolder({
  members, attendance: all(['u-b', 'u-c']), done: doneFair, burnt, overrides, today, system, seed,
});
check('tier 3 fairness: C (0 this round) beats B (1 this round)', fairPick, 'u-c');

// the term count includes burnt days and manual overrides
check('term count: done', termCount('u-c', { done, burnt, overrides }), 1);
check('term count: burnt', termCount('u-x', { done: {}, burnt: { '2026-11-20': 'u-x' }, overrides: {} }), 1);
check('term count: override', termCount('u-y', { done: {}, burnt: {}, overrides: { '2026-11-21': 'u-y' } }), 1);

// overrides and already-marked days beat the picker
check('manual override wins', resolveAssignee({ done: {}, override: 'u-d', picked: 'u-a', fallback: 'u-b', today }), 'u-d');
check('override "-" means nobody', resolveAssignee({ done: {}, override: '-', picked: 'u-a', fallback: 'u-b', today }), '');
check('day already marked done wins', resolveAssignee({ done: { '2026-12-06': 'u-b' }, override: 'u-d', picked: 'u-a', fallback: '', today }), 'u-b');
check('no override: picker decides', resolveAssignee({ done: {}, override: undefined, picked: 'u-a', fallback: 'u-b', today }), 'u-a');

// timetable: no-sheet days and the day's system, read from index.html
const tt = parseTimetable(fs.readFileSync('./index.html', 'utf8'));
const noSheet = (d) => !!tt.OFFD[d];
const systemOf = (d) => tt.SYS[d] || tt.LBL[d] || '';
check('no-sheet: exam day 2026-12-01', noSheet('2026-12-01'), true);
check('no-sheet: exam day 2026-12-02', noSheet('2026-12-02'), true);
check('no-sheet: holiday 2027-01-07', noSheet('2027-01-07'), true);
check('no-sheet: blank first row 2026-11-29', noSheet('2026-11-29'), true);
check('sheet day 2026-12-06 is not skipped', noSheet('2026-12-06'), false);
check('system on 2026-12-06', systemOf('2026-12-06'), 'Chest');
check('system on 2026-12-07 (seminar)', systemOf('2026-12-07'), 'Seminar');

// a member who wants a system that is not today's falls back to the "any" tier
const pOther = pickHolder({
  members: [{ uid: 'u-a', p: 'Neurology' }, { uid: 'u-b', p: '' }],
  attendance: all(['u-a', 'u-b']), done: {}, burnt: {}, overrides: {}, today, system, seed,
});
check('wants a different system = any', ['u-a', 'u-b'].includes(pOther), true);

for (const r of results) console.log(r[3], '|', r[0], '=>', JSON.stringify(r[1]));
console.log('all', results.length, 'checks passed');
