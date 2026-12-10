# Phase 04 — Resource Identity and Provider Registry

**Directive:** EAMILOS-MD-004 §W.3 · **Checkpoint:** CP-03 · **Code:** `packages/cli/src/core/resources/ResourceIdentity.ts`
**Recorded:** 2026-12-10

---

## 1. The five identities, and why they are five

`P04-AC-021`–`030` require harness, provider, account, model and pool to be separately
representable. Phase 03 collapsed them: one `HarnessDescriptor` carried `provider` as a display
string and nothing else, so "the provider" and "the thing that spends money" were not the same
object anywhere in the code.

| Identity | What it is | What it is *not* | Where it lives |
|---|---|---|---|
| **Harness** (`HarnessId`) | the program on disk | not the biller | `bindings[].harnessId` |
| **Provider** (`ProviderId`) | the company settling the charge | not the program | `providers[].id` |
| **Account** (`AccountId`) | a credential a human authorised | not a secret, not a token | `accounts[].id` + label |
| **Model** (`ModelId`) | a model a provider serves | not a provider, not a harness | `models[].id`, provider-qualified |
| **Pool** (`PoolId`) | an allowance ≥2 resources draw down | not inferable from vendor names | `pools[].id` |

`P04-AC-024` requires **provider-qualified** model identity because model names collide across
providers. `panorama-flash` on one vendor is a different resource from `panorama-flash` on another,
with a different allowance, and a registry keyed on the bare model name would merge them.

### Enforcement is a type, not a convention

All five are branded types. `HarnessId` and `ProviderId` are both `string` at runtime, and the
compiler refuses to pass one where the other is expected. A comment saying "don't confuse these"
survives exactly until the next refactor.

```ts
export type HarnessId = Branded<string, 'HarnessId'>;
export const asHarnessId = (value: string): HarnessId => value as HarnessId;
```

### The key is escaped, not concatenated

`resourceKeyString` percent-encodes `|` inside components before joining. Without it,
`{harness: 'a|b', provider: 'c'}` and `{harness: 'a', provider: 'b|c'}` produce the same string, and
two different resources silently share one ledger — a double-counting bug created by string
formatting. Tested (`ResourceIdentity.test.ts`, "cannot be forged by a component containing the
separator").

## 2. The pairings that actually occur

`P04-AC-026`–`028` require these to be representable, and each one is a real configuration a user
can be in:

| Pairing | Concrete case | Consequence for Phase 04 |
|---|---|---|
| one harness → two providers | a CLI pointed at a subscription account and at a metered API key | two resources, two billing classes, **one program name** |
| two harnesses → one provider → one account | two CLIs on one subscription | one shared allowance (V.10) |
| one account → many models | per-model allowances | model is part of the resource key |
| many pools | founder-defined groupings | declared only; never inferred |

`P04-AC-029` — *unknown identity relationships remain explicit*. A harness with no binding has no
resource key, so it **cannot be routed**. It does not fall back to "assume the provider is the
harness name". That failure mode is how a router ends up treating an unconfigured harness as free.

## 3. Billing class resolution

Resolution order is **account → provider → `unknown`**, and the more specific record wins, including
when it wins by being ignorant:

- account `unknown` over provider `free` → **`unknown`**. The account is what gets billed, and it does
  not know. Inheriting `free` from the provider would make an unfunded account look free.
- account absent → provider's class.
- neither → `unknown`.

`P04-AC-030` — every record carries `evidence` with a `strength`. `asserted` is a strength, and it is
the weakest: a catalog entry or a custom definition saying "free" is not evidence of a billing
arrangement, and Free Only refuses it (§`RESOURCE-POLICY-SPECIFICATION.md` §1).

## 4. The registry refuses to load

`ResourceRegistry` validates on construction and **throws** on any problem. It does not warn, repair,
or pick one. The problems it detects:

| Code | Meaning | Why it must be fatal |
|---|---|---|
| `OVERLAPPING_POOLS` | a resource key in two pools | one request subtracted from two allowances (V.10) |
| `DUPLICATE_POOL_MEMBER` | same key twice in one pool | the same double count, locally |
| `POOL_TOO_SMALL` | fewer than two members | shares nothing; the declaration is a mistake |
| `DUPLICATE_BINDING` | two bindings → one key | ambiguous identity |
| `DANGLING_REFERENCE` | binding/account/model/pool names a missing id | a resource with no billing class would be silently `unknown` |
| `CREDENTIAL_MATERIAL_IN_LABEL` | a credential pasted into a label | V.29 — it would be written to disk and printed |
| `DUPLICATE_PROVIDER` / `_ACCOUNT` / `_MODEL` | duplicate ids | ambiguous resolution |

A registry with any of these is not "mostly usable": every decision derived from it is unsound, so it
must not exist. Construction failing is the cheapest possible time to fail.

### The credential check is deliberately narrow

`containsCredentialMaterial` looks for provider prefixes (`sk-`, `sk-ant-`, `AIza`, `ghp_`,
`github_pat_`, `xox[baprs]-`, `Bearer …`, PEM private-key banners) and does not claim to recognise
every secret. It closes the *likely accidental* path — a human pasting a key into a text field — and
`SECURITY-AND-PERSISTENCE.md` §4 records its limits.

## 5. What is not implemented, and is not claimed

| Thing | Status |
|---|---|
| Automatic discovery of provider/account from the environment | **not implemented** — bindings are declared |
| Automatic pool inference from vendor or account equality | **deliberately not implemented** (would create double counts) |
| Per-workspace sub-allowances within an account | representable as separate accounts; not modelled as a dimension |
| Billing class derived from a live provider call | **not implemented** and out of scope under F-02 |
| Provider registry prepopulated for all 35 catalog harnesses | **not done** — see §6 |

`catalog.ts` still holds 35 entries. The resource registry holds **five bindings across four
providers** in the demonstration fixture and **zero** in production defaults. `P04-AC-200` records
this honestly: the catalog is a discovery surface, not a working-integration count, and Phase 04 does
not change that number.

## 6. Requirement trace

`P04-AC-021` harness · `022` provider · `023` account without secrets · `024` provider-qualified
model · `025` pool · `026` many harnesses per pool · `027` many models per pool · `028` multiple
provider configurations · `029` unknown relationships explicit · `030` source provenance.

Evidence: `ResourceIdentity.test.ts` (10 tests), `ResourceRouter.test.ts` "identity isolation",
`phase04-demonstration.mjs` workload A (5 checks).
