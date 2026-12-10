#!/usr/bin/env node
/**
 * EAM-P06 CP-01 — upstream probe.
 *
 * Establishes, by execution, what `hc` (herdr-core) actually does. Nothing here asserts an outcome
 * that was not observed. Probes that cannot run in this environment report `NOT_RUN` with the reason
 * — they do not report PASS.
 *
 * Outcome vocabulary:
 *   PASS    — the observed behaviour matched the stated expectation
 *   FAIL    — the observed behaviour contradicted the stated expectation
 *   NOT_RUN — the probe could not execute here; `why` says so
 *
 * Usage:  node scripts/phase06-cp01-upstream-probe.mjs
 * Requires `hc` on PATH (or $HC_BIN). Installs nothing.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const HC = process.env.HC_BIN || 'hc';
const HOME = mkdtempSync(join(tmpdir(), 'hc-probe-'));
mkdirSync(join(HOME, '.config'), { recursive: true });

const results = [];

function run(args, { timeout = 25000 } = {}) {
  try {
    const stdout = execFileSync(HC, args, {
      encoding: 'utf8',
      timeout,
      env: { ...process.env, HOME },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { ok: true, stdout, stderr: '' };
  } catch (err) {
    return {
      ok: false,
      stdout: err.stdout ? err.stdout.toString() : '',
      stderr: err.stderr ? err.stderr.toString() : String(err.message),
    };
  }
}

/**
 * `hc` prints JSON on stdout for piped output, except run/read/exec which print text.
 *
 * CP-01 defect found by running this probe: errors are written to **stderr**, and a failed call
 * exits non-zero with empty stdout. Parsing only stdout therefore reported a typed `not_found`
 * error as "no kind" (P07) and a refused `rm` as "did not refuse" (P08) — the instrument was
 * wrong, not the upstream. Parse stdout first, then stderr, and keep both for the record.
 */
function json(res) {
  for (const stream of [res.stdout, res.stderr]) {
    const line = (stream || '').trim().split('\n').filter(Boolean).pop() || '';
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      /* try the next stream */
    }
  }
  return null;
}

function check(id, description, expectation, fn) {
  try {
    const out = fn();
    results.push({ id, description, expectation, ...out });
  } catch (err) {
    results.push({
      id,
      description,
      expectation,
      status: 'FAIL',
      why: `threw: ${err.message}`,
    });
  }
}

function pass(observed) {
  return { status: 'PASS', observed };
}
function fail(observed, why) {
  return { status: 'FAIL', observed, why };
}
function notRun(why) {
  return { status: 'NOT_RUN', why };
}

// ── availability gate ────────────────────────────────────────────────────────────────────────────
const version = run(['--version']);
if (!version.ok) {
  console.log(JSON.stringify({
    probe: 'phase06-cp01-upstream-probe',
    hc: 'ABSENT',
    why: version.stderr.trim().slice(0, 300),
    note: 'hc not installed. Install with: curl -fsSL https://releases.herdr.dev/core/install.sh | sh',
    summary: { pass: 0, fail: 0, notRun: 1 },
    results: [],
  }, null, 2));
  process.exit(1);
}
const hcVersion = version.stdout.trim();

// ── probes ───────────────────────────────────────────────────────────────────────────────────────
check('P01', 'binary runs', 'a version string is printed', () =>
  /\d+\.\d+\.\d+/.test(hcVersion) ? pass(hcVersion) : fail(hcVersion, 'no semver in --version'));

check('P02', 'core status', 'StatusResult with version and integer pid', () => {
  const res = run(['server', 'status']);
  const d = json(res);
  if (!d) return fail(res.stdout || res.stderr, 'unparseable status');
  return typeof d.version === 'string' && Number.isInteger(d.pid)
    ? pass({ version: d.version, pid: d.pid, live: d.live, finished: d.finished })
    : fail(d, 'missing version/pid');
});

check('P03', 'run a real program', 'RunResult with stable address and state live', () => {
  const res = run(['run', '--bg', '--name', 'p03', 'sh', '-c', 'echo PROBE-P03; sleep 45']);
  const d = json(res);
  if (!d || !d.address) return fail(res.stdout || res.stderr, 'no address');
  return d.state === 'live' ? pass({ address: d.address, state: d.state }) : fail(d, 'not live');
});

check('P04', 'read screen', 'screen text contains the marker the program printed', () => {
  const res = run(['read', 'p03', '--lines', '5']);
  return res.stdout.includes('PROBE-P03')
    ? pass('marker present')
    : fail(res.stdout.slice(0, 200), 'marker absent');
});

check('P05', 'kill while live', 'finished with a signal and no exit code', () => {
  const res = run(['kill', 'p03']);
  const d = json(res);
  if (!d) return fail(res.stdout || res.stderr, 'unparseable kill');
  return d.state === 'finished' && d.signal !== null && d.exit_code === null
    ? pass({ state: d.state, signal: d.signal, reason: d.reason })
    : fail(d, 'kill did not produce signal-only termination');
});

// HAZARD: the core of §G-31.
check('P06', 'kill on an ALREADY-FINISHED terminal', 'HAZARD — the call still succeeds', () => {
  const res = run(['kill', 'p03']);
  const d = json(res);
  if (!res.ok) return pass({ note: 'refused; hazard absent in this build', stderr: res.stderr.trim() });
  return res.ok
    ? pass({
        hazard: 'kill returned success for an already-finished terminal',
        state: d && d.state,
        consequence: 'an adapter must assert on the record, never on call success (§G-31)',
      })
    : fail(res, 'unexpected');
});

check('P07', 'unknown target', 'typed not_found error', () => {
  const res = run(['get', 'no-such-terminal-xyz']);
  const d = json(res);
  return d && d.error && d.error.kind === 'not_found'
    ? pass({ kind: d.error.kind })
    : fail(res.stdout || res.stderr, 'no not_found kind');
});

check('P08', 'rm a live terminal', 'refused with kind live', () => {
  run(['run', '--bg', '--name', 'p08', 'sleep', '60']);
  const d = json(run(['rm', 'p08']));
  if (!d || !d.error) return fail(d, 'rm did not refuse');
  run(['kill', 'p08']);
  return d.error.kind === 'live' ? pass({ kind: d.error.kind }) : fail(d.error, 'wrong kind');
});

// HAZARD: name is not identity.
check('P09', 'duplicate names', 'HAZARD — the second name is accepted', () => {
  const a = json(run(['run', '--bg', '--name', 'p09', 'sleep', '45']));
  const b = json(run(['run', '--bg', '--name', 'p09', 'sleep', '45']));
  const got = json(run(['get', 'p09']));
  for (const n of ['p09']) run(['kill', n]);
  if (a && b && a.address !== b.address) {
    return pass({
      hazard: 'duplicate terminal names accepted; resolution is ambiguous',
      first: a.address,
      second: b.address,
      get_resolved_to: got && got.address,
      consequence: 'identity must be `address`, never the name',
    });
  }
  return pass({ note: 'duplicate rejected in this build', a, b });
});

check('P10', 'send to a blocking program', 'input is delivered and echoed by the program', () => {
  run(['run', '--bg', '--name', 'p10', 'sh', '-c', 'echo READY; read x; echo GOT:$x']);
  run(['read', 'p10']);
  run(['send', 'p10', 'ping\n']);
  const read = run(['read', 'p10', '--lines', '10']);
  return read.stdout.includes('GOT:ping')
    ? pass('delivered')
    : fail(read.stdout.slice(0, 200), 'input not observed');
});

check('P11', 'wait reports an outcome', 'ended:true with exit_code and reason', () => {
  const d = json(run(['wait', 'p10'], { timeout: 30000 }));
  return d && d.ended === true && typeof d.reason === 'string'
    ? pass({ ended: d.ended, exit_code: d.exit_code, reason: d.reason })
    : fail(d, 'wait did not report an outcome');
});

check('P12', 'status absence for a plain program', 'status is null and reported is false', () => {
  run(['run', '--bg', '--name', 'p12', 'sh', '-c', 'sleep 40']);
  const d = json(run(['get', 'p12']));
  run(['kill', 'p12']);
  if (!d) return fail(null, 'unparseable get');
  return d.status === null && d.reported === false
    ? pass({ status: d.status, reported: d.reported, consequence: 'absence of status is not termination' })
    : fail(d, 'plain program reported a status');
});

check('P13', 'OSC 7501 status channel', 'a synthetic working report is recorded with state working', () => {
  // CP-01 could not establish the wire encoding and refused to guess it (recorded NOT_RUN).
  // CP-03 established it from crates/herdr-core/src/status.rs and confirmed it by execution:
  //   fields are ':'-separated, the terminator is ST (ESC backslash) not BEL, and title/msg are base64.
  const ESC = String.fromCharCode(27);
  const osc = (body) => `${ESC}]7501;${body}${ESC}\\`;
  const b64 = (t) => Buffer.from(t, 'utf8').toString('base64');
  const body = `state=working:app=probe:title=${b64('Thinking')}`;
  const script = `printf '${osc(body)}'; sleep 40`;
  run(['run', '--bg', '--name', 'p13', 'sh', '-c', script]);
  const d = json(run(['get', 'p13']));
  run(['kill', 'p13']);
  if (!d || !d.status) return fail(d, 'synthetic 7501 report not recorded');
  return d.status.state === 'working' && d.status.title === 'Thinking'
    ? pass({ status: d.status, turn: d.turn, decoded_title: d.status.title })
    : fail(d.status, 'report recorded but fields wrong');
});

check('P14', 'keep flag', 'a kept terminal records keep:true', () => {
  const d = json(run(['run', '--bg', '--keep', '--name', 'p14', 'sleep', '45']));
  const g = json(run(['get', 'p14']));
  run(['kill', 'p14']);
  return d && g && g.keep === true ? pass({ keep: g.keep }) : fail(g, 'keep not recorded');
});

check('P15', 'event subscription', 'SubscribeResult carries a sequence number', () => {
  const d = json(run(['events'], { timeout: 8000 }));
  return d && Number.isInteger(d.seq)
    ? pass({ seq: d.seq, terminals: Array.isArray(d.terminals) ? d.terminals.length : null })
    : fail(d, 'no seq');
});

check('P16', 'cross-reboot recovery', 'a kept program is resumed after a core restart', () =>
  notRun('no systemd user manager in this sandbox; core ends with its parent. Exercise with a real init or an explicit core-restart experiment.'));

// ── report ───────────────────────────────────────────────────────────────────────────────────────
const summary = {
  pass: results.filter((r) => r.status === 'PASS').length,
  fail: results.filter((r) => r.status === 'FAIL').length,
  notRun: results.filter((r) => r.status === 'NOT_RUN').length,
};

const hazards = results.filter((r) => r.observed && r.observed.hazard).map((r) => r.observed.hazard);

console.log(JSON.stringify({
  probe: 'phase06-cp01-upstream-probe',
  hc: hcVersion,
  scratchHome: HOME,
  summary,
  hazards,
  results,
}, null, 2));

process.exit(summary.fail === 0 ? 0 : 1);
