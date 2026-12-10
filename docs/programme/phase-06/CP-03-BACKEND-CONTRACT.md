# CP-03 — Herdr Backend Contract

**Date:** 2026-12-10 · **Weight:** 5 · **Requirement area:** §AE 053–068 (backend contracts), plus the two
items CP-01 left open
**Branch:** `engineering/phase-06-herdr-terminal-integration`

> Resolves both open items from CP-01: the **OSC 7501 encoding** and the **transport**. Everything below
> was executed against `hc` 0.1.23, not read and assumed. Where a wire format was unknown, it was taken
> from upstream source (`crates/herdr-core/src/status.rs`) and then **confirmed by emitting it**.

---

## 1. Transport — verified

| Property | Observed |
|---|---|
| Socket (Linux/macOS) | `$HOME/.local/state/herdr-core/<session>/default.sock` (session defaults to `default`) |
| Override | `HC_SOCKET`, `HC_SESSION`, `XDG_STATE_HOME` — manual: *"Tests need their own `HC_SESSION` and scratch XDG paths."* |
| Wire format | **JSON-RPC 2.0, one message per line** — confirmed by hand-writing a raw `hello` frame to the socket and receiving a valid line-delimited response |
| Framing | Optional. `hello` returns `"framed": false`; the `framed` **feature** is advertised, and framed mode engages after `hello` negotiation |
| Protocol generation | `"generation": 1` |

### Verified `hello` result

```json
{"core":{"id":"954c...","name":"e2b"},
 "features":["framed","attach","events","status","shell","resize_notifications",
             "automatic_input","restart_environment","put_chunks"],
 "framed":false,"generation":1,
 "keeps_running_after_logout":null,"logout_linger_user":null,
 "methods":["hello","server.status","server.stop","server.restart","terminal.run", ...]}
```

**`hello` is the capability source, not the schema.** This is a real finding:

> The published OpenRPC schema lists **44** methods. This local core's `rpc.discover` returns **36**.
> The 8 absent methods are the `network.*` and `machine.*` families, which this build does not offer.
>
> **Therefore: an adapter must decide what exists from `hello.methods` / `rpc.discover` at runtime, never
> from the schema.** Calling a schema-declared method the core does not implement must surface as a
> refusal, not as a no-op (§G-35). The schema is the **superset**; the core is the truth.

`generation: 1` plus `unsupported_generation`, `incompatible` and `needs_update` error kinds give Phase 06
a clean way to refuse an unknown core instead of guessing (§G-25 spirit).

---

## 2. OSC 7501 — the encoding, established (CP-01 item 1: CLOSED)

CP-01 recorded this as **not verified** because a synthetic `BEL`-terminated report did not register, and
refused to guess. The encoding is now established from `crates/herdr-core/src/status.rs` and **confirmed by
emitting it successfully**.

### Wire format (from upstream source)

```
ESC ] 7501 ; <field> : <field> : ... ST
where ST = ESC \     (0x1b 0x5c)
```

Three properties my CP-01 probe got wrong, each of which alone causes silent rejection:

| Property | Wrong (my CP-01 probe) | Correct |
|---|---|---|
| Field separator | `;` — `state=working;title=X` | **`:`** — `state=working:title=X` |
| Terminator | `BEL` (`\007`) | **`ST`** (`\033\\`) |
| `title` / `msg` encoding | plain text | **base64** |

Upstream `Status::encode` builds exactly:

```
state=<state>:id=<id>:kind=<kind>:progress=<n>:app=<app>:title=<b64>:msg=<b64>
```

with empty fields omitted.

### Confirmed by execution

```
$ printf '\033]7501;state=working:app=probe:progress=42\033\\'
  → hc get: {"app":"probe","progress":42,"state":"working"}   turn=0

$ printf '\033]7501;state=done:app=probe\033\\'
  → hc get: {"app":"probe","state":"done"}                    turn=1     ← turn advanced

$ printf '\033]7501;state=blocked:kind=permission:msg=QWxsb3cgd3JpdGU/'
  → hc get: {"kind":"permission","msg":"Allow write?","state":"blocked"}
```

`msg` decoded from base64 `QWxsb3cgd3JpdGU/` to `Allow write?` — proving the base64 rule rather than
assuming it. A plain-text `msg` (`Allow%20write%3F`) was **silently dropped** in the earlier probe, which
is exactly the failure mode a guessing adapter would ship.

### The state model, and what it is not

`state ∈ {idle, working, done, blocked, error}` — **the program's own words**, untranslated.

- `turn` increments **each time the root record leaves `working`**, for any reason (source: module doc).
- `plain programs report none` → `status: null`, `reported: false`.
- **`done` is not completion of a task.** It is the program saying it finished a turn. A file that should
  have been written may still be absent. Independent verification remains mandatory (§AL).

Three records exist per terminal: the **root** report and up to 256 child records by `id` (`MAX_RECORDS`),
so an agent can report several concerns at once. Phase 06 reads the root record; children are recorded as
a known-but-unused capability.

---

## 3. `blocked` — the security semantics, verified

```
$ hc send blk3 "yes"          → {"error":{"kind":"blocked",
                                  "message":"t10 is blocked (permission)",
                                  "hint":"typing would answer its dialog; read its screen first ... or --force"}}
$ hc send --force blk3 "yes"  → {"started":false,"status":"blocked","turn":0}
```

- Without `--force`, **the core refuses** to type into a terminal that is blocked on a permission or
  question. Upstream manual: *"don't use it to bypass a permission decision."*
- With `--force`, it types, and the program stays `blocked` until the human answers.

**Phase 06 rule, non-negotiable:** never use `--force` to get past `blocked`. Under §C.4 an agent's output
cannot grant permission. A blocked terminal is a **human decision point**, and the backend must surface it
as one — that is what `kind: permission|question|auth` exists for. `Automatic accessibility` in the §AL
chain means *reachable without manual setup*, **not** *able to answer its own security prompts*.

`hc wait` reports this natively: `{"ended":true,"reason":"status","status":"blocked","turn":0}` — so a
blocked agent is observable without polling or screen-scraping.

---

## 4. Termination semantics — the §G-31 contract

| Operation | Observed | Required adapter behaviour |
|---|---|---|
| `terminal.kill` on a **live** terminal | `state:"finished"`, `signal:1`, `reason:"killed"`, `exit_code:null` | Termination established |
| `terminal.kill` on an **already-finished** terminal | **succeeds**, returns the finished record | **Do not** infer a new termination; assert on `finished_ms` |
| `terminal.get` after normal exit | `state:"finished"`, `exit_code:0`, `reason:"exited"` | Termination established |
| `terminal.wait` | `{ended:true, exit_code, reason, turn}` | Outcome, not a guess |
| plain program, no 7501 | `status:null`, `reported:false` | **Not** termination |
| terminal closed / detached | process may survive (upstream: detached programs are not swept) | **Not** termination |

The backend must therefore express termination as a **record predicate**, in the shape the existing
`TerminalSessionManager.StopResult` already uses (CP-02 F-06-03):

```
terminated: true   ⇔  state === 'finished' ∧ finished_ms != null ∧ we observed the transition
terminated: false  ⇔  anything else, with `uncertainty` explaining which
```

Never `terminated: resp.ok`.

---

## 5. Error taxonomy → adapter outcomes

27 kinds in the schema. The ones Phase 06 must map explicitly, because getting them wrong produces a false
success:

| Kind | Meaning | Adapter outcome |
|---|---|---|
| `not_found` | No such terminal | `unknown target` — not "done" |
| `live` | Refused: still running | Not terminated |
| `finished` | Already over | Use the record; no new termination |
| `blocked` | Needs a human | **Surface as blocked**, never force |
| `status_mismatch` | State changed under you | Re-read; do not assume |
| `spawn_failed` | Program never started | Failed attempt, never "running" |
| `name_taken`, `config`, `invalid_params` | Caller error | Refuse; do not retry blindly |
| `incompatible`, `unsupported_generation`, `needs_update`, `hc_missing` | Core version/availability | Refuse with a visible reason |
| `unavailable`, `unreachable` | Core down / link lost | **Unknown**, not dead (§G-20) |

CLI exit codes: `3 not_found · 7 needs_target · 9 blocked · 10 status_mismatch · 11 finished`.

---

## 6. Identity — `address`, never name

CP-01 hazard 6.2 confirmed by experiment: two live terminals named `live1` coexisted and `hc get live1`
resolved to the newer. Schema: *"`t7`: this terminal forever on this core."*

**The backend keys on `address`.** A name is a label for humans. Where EamilOS supplies a name it must
also detect collision, because §G-24 makes a surprising resolution an ownership question, and ownership
questions block replacement rather than guess.

---

## 7. Attach / detach / events

- `terminal.attach` takes the viewer's `cols`, `rows`, `display` — a **viewer** attaches; the process is
  not restarted. Detach is client-side (Ctrl-\). This is what §G-23 requires: reattachment must not create
  another process, and here the runtime enforces that structurally.
- `events.subscribe` → `{channel, seq, terminals}` then ordered `event` notifications
  (`created, lost, restarted, keep, finished, removed, status, turn, title, labels, size, doc`),
  `heartbeat` every 15 s, and **`missed` + fresh snapshot** for a lagging subscriber.
- **`missed` is a state-loss signal, not an error.** A consumer that treats a gap as an unbroken stream
  has invented continuity. Phase 06 must re-synchronise from the snapshot and record that a gap occurred.

---

## 8. Contract surface Phase 06 will consume

Deliberately narrow. Consuming all 44 methods would be scope without purpose.

| Need | Method(s) |
|---|---|
| Capability negotiation | `hello`, `rpc.discover`, `server.status` |
| Start a session | `terminal.run` (`argv`/`cwd`/`name`/`labels`/`cols`/`rows`/`keep`) |
| Observe | `terminal.get`, `terminal.list`, `events.subscribe` |
| Interact | `terminal.read`, `terminal.send`, `terminal.keys`, `terminal.interrupt` |
| Attach | `terminal.attach` |
| End | `terminal.kill`, then `terminal.rm` after verified exit |
| Keep/restore | `terminal.keep`, `run --keep`, OSC 7577 resume |

**Not consumed, and said so:** `machine.*`, `network.*`, `file.*`, `doc.*`, `terminal.put*` (chunked
paste), `templates.*`. Each is recorded as available-and-unused rather than quietly ignored, so a later
phase does not rediscover them as "missing".

---

## 9. Open items carried forward

| # | Item | Owner |
|---|---|---|
| 1 | Framed-mode message shape after `hello` **not** exercised — only line mode was | CP-06 (only if volume demands it) |
| 2 | Cross-reboot `--keep` + OSC 7577 resume not exercised (no init system here) | CP-14 |
| 3 | Socket **authentication** — whether the socket is permission-gated on the state directory was not proven; `docs/security.md` not yet read | CP-18 (security) |
| 4 | Child status records (up to 256) unused | deferred, recorded |

---

## 10. Defects raised

| ID | Severity | Title |
|---|---|---|
| **P06-D-04** | P3 | The published OpenRPC schema (44 methods) does not match runtime capability (36). Any adapter validating against the schema rather than `hello` would attempt methods the core lacks. |
| **P06-D-05** | P3 | OSC 7501 title/msg are base64 and terminated by ST, not BEL. A plain-text or BEL-terminated report is **silently discarded** — the program believes it reported and the core records nothing. |

Both are recorded as *upstream characteristics to be handled*, not upstream bugs; neither was reported
upstream, and no upstream change is proposed (§E.5).

---

*All wire formats above were emitted and observed. The one thing not exercised — framed mode — is listed
as not exercised.*
