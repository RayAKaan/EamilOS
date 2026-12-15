# Phase 04 — Shared Resource and Reservation Specification

**Directive:** EAMILOS-MD-004 §W.9 · **Checkpoint:** CP-08
**Code:** `core/resources/Reservations.ts` · **Recorded:** 2026-12-10

---

## 1. The bug this prevents

Two harnesses, one account, one allowance of 1000 units. Without a shared ledger the router sees two
independent resources each believing they have 1000 remaining, dispatches 2000 units of work, and the
second thousand fails at the provider — after the work was attempted, after a checkpoint, after the
founder's time. On a metered resource it also costs money for work that cannot complete.

`Counterfactual.test.ts` CF-4 constructs exactly this: the naive per-resource ledger admits both 80-unit
reservations against a 100-unit allowance.

**This is not only a cross-harness problem.** OpenAI documents "shared limits" where several *models*
of one provider draw on one allowance (`PROVIDER-RESOURCE-EVIDENCE.md` §2.2, §3.3). Pool membership is
therefore by **resource key**, which includes the model — so both cases are the same mechanism.

## 2. Pools (`P04-AC-104`, `-106`)

A pool is `≥2` resource keys sharing one declared quota. Rules:

- **Declared, never inferred.** Nothing in the product will decide that two resources look like they
  share an allowance. Inferring from "same vendor" is how a router manufactures a limit that does not
  exist, or misses one that does.
- **One pool per key.** Overlapping pools are rejected at registry construction
  (`OVERLAPPING_POOLS`), because otherwise one request is subtracted from two allowances.
- **`≥2` members.** A one-member pool shares nothing; the declaration is a mistake and is rejected.

`P04-AC-106` — an *unknown* sharing relationship is represented by **absence of a pool**. The registry
does not claim two resources are independent when nobody established it; each simply keeps its own
ledger and the founder may declare a pool when they know better.

## 3. The single mapping that enforces V.10

```ts
ledgerKeyFor(registry, key) → pool ? `pool:${pool.id}` : resourceKeyString(key)
```

Every reservation goes through this one function. Because it exists in one place, no code path can
reserve against a member *and* its pool — there is no second route to the ledger.

## 4. Reservations (`P04-AC-107`–`114`)

| Property | Behaviour | Requirement |
|---|---|---|
| logical only | a reservation is EamilOS's own bookkeeping | `-108` |
| capacity required | `capacity: null` refuses; unknown is not unlimited | `-109`, V.4 |
| owner | every reservation names its holder | `-110` |
| release | idempotent, applies consumption once | `-111`, `-115` (dup events) |
| expiry | TTL; expired reservations stop counting | `-112` |
| recovery | a dead holder's reservation expires rather than leaking | `-113` |
| reconciliation | actual consumption recorded on release | `-114` |

### Reservations are not provider guarantees (`P04-AC-108`)

A reservation is a promise EamilOS makes to itself. It does not reserve anything at the provider, and
nothing in the product claims it does. Its purpose is to stop *this process* from over-dispatching
against an allowance it believes it has. Concurrent dispatch from another machine is outside its
reach, and that is stated rather than implied.

### Consumption is not undone by release

`release(id, consumed)` records consumption; releasing again does not record it twice. A released
reservation's consumed amount **stays** against capacity, because that usage actually happened. The
capacity check is `reserved + consumed + requested > capacity`, not `reserved + requested > capacity`.
Getting this wrong would hand back capacity that was spent.

### Expiry is computed, not trusted

`entry()` and `reservedFor()` exclude reservations past their TTL regardless of whether a sweep has
run, so a long-idle process cannot hold capacity by never calling anything. `expiredReservations` is
reported so a leak is visible rather than silently absorbed (`P04-AC-112`).

### Recovery (`P04-AC-113`)

The process that took a reservation can die and never call `release`. TTL is the recovery mechanism,
and it is the only one that survives a `SIGKILL`. Reservations are also persisted
(`P04-AC-174`, `ResourceStore.ts`) so a restart sees what the previous process believed it held.

## 5. Future parallel allocation (`P04-AC-115`)

Documented, not implemented. MD-004 §D.2 places parallel-execution redesign out of scope. The
interface that a future phase would need already exists and is stable:

```ts
reserve(request: ReservationRequest): ReserveOutcome   // atomic check-and-take
release(id: string, actualConsumption?: number): LedgerEntry
activeReservations(): Reservation[]                    // the leak report
```

A distributed ledger would replace the `Map` behind these three methods. Nothing else in Phase 04
assumes the ledger is in-process except the persistence revision guard, which already handles two
processes on one file (`SECURITY-AND-PERSISTENCE.md` §3).

## 6. Requirement trace

`P04-AC-104`–`115`. Evidence: `Reservations.test.ts` (12 tests),
`ResourceRouter.test.ts` "reservations routed through the authority",
`Counterfactual.test.ts` CF-4, CF-11, `phase04-demonstration.mjs` workload H (4 checks).
