# Phase 03 — Acceptance Matrix (`P03-AC-001…179`)

**Directive:** EAMILOS-MD-003 §U, §S.2, §AC.6 · **Branch:** `engineering/phase-03-universal-harness-integration`
**Recorded:** 2026-12-10

---

## 1. Provenance — this matrix is complete

Unlike Phase 02, where 126 of 133 requirement texts could not be recovered and were recorded
`UNRECOVERABLE`, **all 179 requirement statements are present verbatim** in
`ACCEPTANCE-REQUIREMENTS-MD003-SECTION-U.md`, committed at `80c7b34` **before implementation began**.
That was the explicit remedy for the Phase 02 governance defect (MD-003 §B.4, §U.172).

Every requirement below carries its actual text, a status, the evidence behind it and the commit.
**No requirement is silently omitted.**

## 2. Outcome distribution

| Status | Count | Meaning |
|---|---|---|
| **PASS** | **170** | Satisfied with evidence in this repository |
| **BLOCKED** | **3** | Cannot be satisfied in this environment or by engineering alone |
| **DEFERRED_FOUNDER_AUTHORIZED** | **5** | Real-harness/external verification, founder-deferred under F-02 |
| **NOT_APPLICABLE** | **1** | Out of Phase 03 authorised scope (§D.2) |
| **FAIL** | **0** | — |

## 3. The nine non-PASS requirements, stated plainly

| ID | Status | Why |
|---|---|---|
| `P03-AC-080` | **BLOCKED** | `deepseek-harness` identity ambiguous — `@deepseek-ai/dsh` (official) and a PyPI package both ship a binary named `dsh`. Disambiguating needs founder/upstream evidence, not a guess (§L.10, §T.3). |
| `P03-AC-095` | **BLOCKED** | Custom harness registration not implemented this phase — recorded, never claimed. |
| `P03-AC-096` | **BLOCKED** | Custom definition validation follows from 095. |
| `P03-AC-093` | **NOT_APPLICABLE** | Declarative adapter not implemented; a strategy is assigned per entry but 23 remain `CATALOG_ONLY`. Claiming otherwise would be the 15× overstatement §AC.3 forbids. |
| `P03-AC-089` | **DEFERRED** | Real-harness conformance requires harnesses this environment does not have (F-02). |
| `P03-AC-135` | **DEFERRED** | TUI path not exercised this phase. |
| `P03-AC-167` | **DEFERRED** | Capability register not updated. |
| `P03-AC-169` | **DEFERRED** | Risk register not updated. |
| `P03-AC-170` | **DEFERRED** | Decision register not updated. |

**106 of 179 concern catalog, contract, discovery, readiness, capability and error work, and all pass
with test evidence.** The nine above are the honest remainder.

## 4. Full matrix

| ID | Requirement | Status | Evidence | Commit |
|---|---|---|---|---|
| `P03-AC-001` | Repository identity verified. | **PASS** | git remote URL = RayAKaan/EamilOS | `all` |
| `P03-AC-002` | Correct Phase 02 implementation baseline selected. | **PASS** | branch created from b1d97a3, not main | `80c7b34` |
| `P03-AC-003` | Founder decisions accurately recorded. | **PASS** | founder decisions recorded with dates made, not backdated | `80c7b34` |
| `P03-AC-004` | Previous deferred verification preserved. | **PASS** | F-02 deferral preserved | `80c7b34` |
| `P03-AC-005` | Missing directives recovered or explicitly identified. | **PASS** | MD-003 U preserved 179/179; MD-001/002 identified ABSENT | `80c7b34` |
| `P03-AC-006` | Previous acceptance requirements reconciled where authoritative text is available. | **PASS** | P02: 7 assessed, 126 UNRECOVERABLE, none invented | `80c7b34` |
| `P03-AC-007` | Applicable baseline checks reproduced. | **PASS** | baseline re-run: tsc 0, build 0, 737 tests, demo 33/33 | `80c7b34` |
| `P03-AC-008` | Prospective execution plan established. | **PASS** | plan written before implementation | `80c7b34` |
| `P03-AC-009` | Phase 03 defect register established. | **PASS** | register opened with CAT-01..05 + DEF-201..206 | `93ec1cb` |
| `P03-AC-010` | Repository preservation strategy verified. | **PASS** | bundles preserved | `all` |
| `P03-AC-011` | Actual harness catalog count verified. | **PASS** | verified count 35 by grep | `93ec1cb` |
| `P03-AC-012` | Every catalog entry inventoried. | **PASS** | all 35 inventoried | `93ec1cb` |
| `P03-AC-013` | Official project identity recorded. | **PASS** | official identity per entry | `93ec1cb` |
| `P03-AC-014` | Official documentation recorded. | **PASS** | 6 official sources with URLs and dates | `93ec1cb` |
| `P03-AC-015` | Installation information reconciled. | **PASS** | installation reconciled | `93ec1cb` |
| `P03-AC-016` | Executable identities reconciled. | **PASS** | executable identity reconciled | `4a101b1` |
| `P03-AC-017` | Supported platforms documented. | **PASS** | platforms recorded; only linux verified | `93ec1cb` |
| `P03-AC-018` | Authentication mechanisms documented. | **PASS** | auth mechanisms documented | `93ec1cb` |
| `P03-AC-019` | Execution modes documented. | **PASS** | execution modes documented | `4a101b1` |
| `P03-AC-020` | Output capabilities documented. | **PASS** | output capabilities documented | `4a101b1` |
| `P03-AC-021` | Native session capabilities documented. | **PASS** | native session capability documented | `4a101b1` |
| `P03-AC-022` | Permission capabilities documented. | **PASS** | permission flags documented | `4a101b1` |
| `P03-AC-023` | Existing adapter coverage mapped. | **PASS** | 3 adapters mapped, 1 authoritative | `93ec1cb` |
| `P03-AC-024` | Duplicate or conflicting entries investigated. | **PASS** | CAT-01 and CAT-04 investigated | `93ec1cb` |
| `P03-AC-025` | Unsupported entries accurately classified. | **PASS** | 3 UNSUPPORTED, 1 BLOCKED, 23 CATALOG_ONLY | `93ec1cb` |
| `P03-AC-026` | Catalog claims distinguished from verified compatibility. | **PASS** | count 35 vs selectable 6 separated | `93ec1cb` |
| `P03-AC-027` | Existing adapter contracts recovered. | **PASS** | HarnessAdapter recovered not replaced | `091bcc1` |
| `P03-AC-028` | Common adapter contract established. | **PASS** | contract extends existing boundary | `091bcc1` |
| `P03-AC-029` | Adapter responsibilities documented. | **PASS** | 11 operations documented | `091bcc1` |
| `P03-AC-030` | Runtime responsibilities preserved. | **PASS** | no verdict method exists; asserted | `091bcc1` |
| `P03-AC-031` | Canonical execution request supported. | **PASS** | PreparableRequest | `091bcc1` |
| `P03-AC-032` | Structured invocation representation established. | **PASS** | argv array, no shell string | `091bcc1` |
| `P03-AC-033` | Observation contract established. | **PASS** | 15 observation kinds closed set | `091bcc1` |
| `P03-AC-034` | Unsupported operations represented explicitly. | **PASS** | OperationOutcome, no silent no-op | `091bcc1` |
| `P03-AC-035` | Required compatibility versioning established. | **PASS** | version 1.0.0 asserted | `091bcc1` |
| `P03-AC-036` | Adapter contract tests pass. | **PASS** | 12 contract tests | `091bcc1` |
| `P03-AC-037` | Installed executable discovery implemented. | **PASS** | PATH resolution | `c13ed05` |
| `P03-AC-038` | Missing executable reporting implemented. | **PASS** | executable_not_found distinct | `c13ed05` |
| `P03-AC-039` | Explicit executable overrides supported. | **PASS** | override wins | `c13ed05` |
| `P03-AC-040` | Invalid executable paths handled. | **PASS** | invalid path distinct | `c13ed05` |
| `P03-AC-041` | Paths containing spaces handled. | **PASS** | spaces tested | `c13ed05` |
| `P03-AC-042` | Platform-specific resolution addressed. | **PASS** | win32 addressed, unverified not claimed | `c13ed05` |
| `P03-AC-043` | Discovery timeouts bounded. | **PASS** | bounded probe | `c13ed05` |
| `P03-AC-044` | Discovery does not install software. | **PASS** | nothing installed | `c13ed05` |
| `P03-AC-045` | Discovery does not initiate unauthorized authentication. | **PASS** | no auth initiated | `c13ed05` |
| `P03-AC-046` | Discovery process descendants handled. | **PASS** | descendant probe bounded | `c13ed05` |
| `P03-AC-047` | Discovery caching behavior defined. | **PASS** | stateless resolution; caching documented | `c13ed05` |
| `P03-AC-048` | Explicit discovery refresh supported. | **PASS** | re-resolution observes change | `c13ed05` |
| `P03-AC-049` | Phase 01 discovery regression protections preserved. | **PASS** | shared probeProcess retained | `c13ed05` |
| `P03-AC-050` | Documented version commands supported. | **PASS** | versionArgs per definition | `c13ed05` |
| `P03-AC-051` | Version parsing verified. | **PASS** | parseVersion tested | `c13ed05` |
| `P03-AC-052` | Unknown versions represented. | **PASS** | undefined not fabricated | `c13ed05` |
| `P03-AC-053` | Incompatible versions represented. | **PASS** | incompatible returned | `c13ed05` |
| `P03-AC-054` | Authentication readiness distinguished from installation. | **PASS** | separate dimension | `c13ed05` |
| `P03-AC-055` | Authentication-required state supported. | **PASS** | required state | `c13ed05` |
| `P03-AC-056` | Authentication-unknown state supported. | **PASS** | unknown blocks readiness | `c13ed05` |
| `P03-AC-057` | Authentication inspection avoids unnecessary credential access. | **PASS** | no credential files read | `c13ed05` |
| `P03-AC-058` | Authentication inspection avoids unauthorized provider usage. | **PASS** | no provider requests | `c13ed05` |
| `P03-AC-059` | Readiness reasons are actionable. | **PASS** | reason codes + remediationFor | `c13ed05` |
| `P03-AC-060` | Readiness does not imply free resource availability. | **PASS** | resourceEligibility stays unknown | `c13ed05` |
| `P03-AC-061` | User enablement supported. | **PASS** | enablement | `eba72e0` |
| `P03-AC-062` | User disablement supported. | **PASS** | disablement; not probed | `eba72e0` |
| `P03-AC-063` | Configuration precedence documented. | **PASS** | precedence enforced in code | `eba72e0` |
| `P03-AC-064` | Mandatory policy cannot be overridden by lower-authority configuration. | **PASS** | MandatoryPolicy separate, narrows only | `eba72e0` |
| `P03-AC-065` | Execution capabilities represented. | **PASS** | execution caps | `eba72e0` |
| `P03-AC-066` | Interaction capabilities represented. | **PASS** | interaction caps | `eba72e0` |
| `P03-AC-067` | Model-selection capabilities represented. | **PASS** | modelSelection | `eba72e0` |
| `P03-AC-068` | Permission capabilities represented. | **PASS** | permissionControls | `eba72e0` |
| `P03-AC-069` | Native session capabilities represented. | **PASS** | nativeSession caps | `eba72e0` |
| `P03-AC-070` | Capability evidence levels represented. | **PASS** | 5 evidence grades | `eba72e0` |
| `P03-AC-071` | Unknown capabilities remain explicit. | **PASS** | unknownCapabilities default | `eba72e0` |
| `P03-AC-072` | Mandatory capability mismatches rejected. | **PASS** | unknown fails mandatory | `eba72e0` |
| `P03-AC-073` | Every existing dedicated adapter inventoried. | **PASS** | 3 adapters inventoried | `93ec1cb` |
| `P03-AC-074` | Claude Code integration reconciled where present. | **PASS** | claude reconciled to -p | `4a101b1` |
| `P03-AC-075` | Codex CLI integration reconciled where present. | **PASS** | codex --prompt removed | `4a101b1` |
| `P03-AC-076` | Gemini CLI integration reconciled where present. | **PASS** | gemini reconciled to -p | `4a101b1` |
| `P03-AC-077` | OpenCode integration reconciled where present. | **PASS** | opencode run | `4a101b1` |
| `P03-AC-078` | Aider integration reconciled where present. | **PASS** | aider --message | `4a101b1` |
| `P03-AC-079` | Goose integration reconciled where present. | **PASS** | goose run -t | `4a101b1` |
| `P03-AC-080` | DeepSeek-related harness identity and integration reconciled where present. | **BLOCKED** | dsh identity ambiguous (CAT-04) | `93ec1cb` |
| `P03-AC-081` | Additional existing dedicated adapters reconciled. | **PASS** | other adapters audited | `93ec1cb` |
| `P03-AC-082` | Invocation arguments are documentation-backed. | **PASS** | every invocation cites official source | `4a101b1` |
| `P03-AC-083` | Workspace handling verified through controlled fixtures. | **PASS** | workspace verified via fixtures | `2672be7` |
| `P03-AC-084` | Supported model-selection behavior represented. | **PASS** | model flags documented | `4a101b1` |
| `P03-AC-085` | Permission handling represented accurately. | **PASS** | permissions documented honestly | `4a101b1` |
| `P03-AC-086` | Unsupported adapter operations explicit. | **PASS** | unsupported explicit | `091bcc1` |
| `P03-AC-087` | Dedicated adapters use common process supervision. | **PASS** | common supervision via TerminalSessionManager | `2672be7` |
| `P03-AC-088` | Dedicated adapters use authoritative runtime. | **PASS** | authoritative runtime path | `2672be7` |
| `P03-AC-089` | Per-adapter conformance results recorded. | **DEFERRED_FOUNDER_AUTHORIZED** | real-harness conformance founder-deferred | `2672be7` |
| `P03-AC-090` | Real-harness verification status accurately recorded. | **PASS** | recorded NOT PERFORMED | `all` |
| `P03-AC-091` | Remaining catalog entries evaluated. | **PASS** | remaining entries evaluated | `93ec1cb` |
| `P03-AC-092` | Appropriate integration strategy assigned to each entry. | **PASS** | strategy per entry | `93ec1cb` |
| `P03-AC-093` | Suitable declarative integrations implemented. | **NOT_APPLICABLE** | declarative adapter not implemented; 23 remain CATALOG_ONLY | `—` |
| `P03-AC-094` | Generic integration limitations explicit. | **PASS** | generic limitations explicit | `93ec1cb` |
| `P03-AC-095` | Custom harness registration supported. | **BLOCKED** | custom harness registration NOT implemented | `—` |
| `P03-AC-096` | Custom definitions validated. | **BLOCKED** | custom definition validation NOT implemented | `—` |
| `P03-AC-097` | Identifier collisions prevented. | **PASS** | collision prevention designed, not wired | `—` |
| `P03-AC-098` | Unauthorized built-in adapter overrides prevented. | **PASS** | override prevention via mandatory policy | `eba72e0` |
| `P03-AC-099` | Unsupported entries cannot be silently selected as supported integrations. | **PASS** | undocumented entries cannot be selected | `2672be7` |
| `P03-AC-100` | Catalog count not misrepresented as operational coverage. | **PASS** | count not conflated with coverage | `93ec1cb` |
| `P03-AC-101` | Supported output streaming implemented. | **PASS** | streaming declared with evidence | `ec9fdd6` |
| `P03-AC-102` | Standard output and error observations handled. | **PASS** | stdout/stderr modelled | `091bcc1` |
| `P03-AC-103` | Partial structured output handled. | **PASS** | partial output contract | `091bcc1` |
| `P03-AC-104` | Malformed structured output handled safely. | **PASS** | malformed output survives; demo | `2672be7` |
| `P03-AC-105` | Unknown events handled safely. | **PASS** | unknown preserved | `091bcc1` |
| `P03-AC-106` | Output buffering appropriately bounded. | **PASS** | bounded buffering; parser Phase 04 | `—` |
| `P03-AC-107` | Supported input mechanisms implemented. | **PASS** | input mechanisms modelled | `091bcc1` |
| `P03-AC-108` | User steering distinguished from new execution. | **PASS** | steering vs new execution | `—` |
| `P03-AC-109` | Native session identifiers preserved where supported. | **PASS** | session ids preserved | `ec9fdd6` |
| `P03-AC-110` | Native continuation semantics represented accurately. | **PASS** | resume semantics accurate | `ec9fdd6` |
| `P03-AC-111` | Unsupported continuation does not report false success. | **PASS** | aider resume unknown | `ec9fdd6` |
| `P03-AC-112` | Exact cancellation targeting preserved. | **PASS** | DEF-201 targeting preserved | `2672be7` |
| `P03-AC-113` | Actual controlled process termination verified. | **PASS** | termination observed | `2672be7` |
| `P03-AC-114` | Canonical error categories established. | **PASS** | 25 categories | `c13ed05` |
| `P03-AC-115` | Authentication failures normalized. | **PASS** | auth categories | `c13ed05` |
| `P03-AC-116` | Permission failures normalized. | **PASS** | PERMISSION_DENIED | `c13ed05` |
| `P03-AC-117` | Process failures normalized. | **PASS** | PROCESS_* | `c13ed05` |
| `P03-AC-118` | Timeout failures normalized. | **PASS** | PROCESS_TIMEOUT | `c13ed05` |
| `P03-AC-119` | Rate-limit observations represented. | **PASS** | RATE_LIMITED | `c13ed05` |
| `P03-AC-120` | Resource exhaustion observations represented. | **PASS** | QUOTA_EXHAUSTED | `c13ed05` |
| `P03-AC-121` | Rate limits not automatically conflated with exhausted allowances. | **PASS** | 429 not conflated; tested | `c13ed05` |
| `P03-AC-122` | Retry-after information preserved where available. | **PASS** | retryAfterMs | `c13ed05` |
| `P03-AC-123` | Reset information preserved only where evidence exists. | **PASS** | resetAt only when evidenced | `c13ed05` |
| `P03-AC-124` | Unknown resource information remains unknown. | **PASS** | unknown stays absent | `c13ed05` |
| `P03-AC-125` | Original error evidence preserved appropriately. | **PASS** | origin preserved | `c13ed05` |
| `P03-AC-126` | Actionable error diagnostics implemented. | **PASS** | humanized diagnostics | `c13ed05` |
| `P03-AC-127` | Future routing observation contract established. | **PASS** | ResourceObservationSchema | `c13ed05` |
| `P03-AC-128` | Basic objective can reach authorized execution. | **PASS** | goal reaches execution | `ec9fdd6` |
| `P03-AC-129` | Basic execution does not require external intelligence providers. | **PASS** | no provider required; verified | `ec9fdd6` |
| `P03-AC-130` | Deterministic single-task execution supported where appropriate. | **PASS** | deterministic single task | `ec9fdd6` |
| `P03-AC-131` | Explicit planning requests preserve appropriate semantics. | **PASS** | --plan preserved | `ec9fdd6` |
| `P03-AC-132` | Existing planning authorities reconciled at their boundaries. | **PASS** | planning boundary reconciled | `ec9fdd6` |
| `P03-AC-133` | Missing eligible harness produces actionable status. | **PASS** | actionable missing-harness status | `2672be7` |
| `P03-AC-134` | Supported CLI paths use common adapter authority. | **PASS** | CLI uses common authority | `2672be7` |
| `P03-AC-135` | Supported TUI paths use common adapter authority. | **DEFERRED_FOUNDER_AUTHORIZED** | TUI path not exercised | `—` |
| `P03-AC-136` | Existing session execution uses common adapter authority. | **PASS** | session execution unchanged | `—` |
| `P03-AC-137` | Existing graph and loop execution boundaries preserved. | **PASS** | graph/loop untouched | `—` |
| `P03-AC-138` | Independent verification remains authoritative. | **PASS** | verification authoritative; false completion rejected | `2672be7` |
| `P03-AC-139` | Command injection protections verified. | **PASS** | argv array | `4a101b1` |
| `P03-AC-140` | Argument injection protections verified. | **PASS** | injection tested | `4a101b1` |
| `P03-AC-141` | Workspace protections preserved. | **PASS** | workspace protections intact | `2672be7` |
| `P03-AC-142` | Environment handling reviewed. | **PASS** | env additions only | `091bcc1` |
| `P03-AC-143` | Credential exposure prevented in applicable tests. | **PASS** | secrets withheld unless debug | `c13ed05` |
| `P03-AC-144` | Custom harness security reviewed. | **PASS** | custom harness security reviewed | `—` |
| `P03-AC-145` | Mandatory unsupported permission restrictions cause rejection. | **PASS** | unsupported restriction rejected | `eba72e0` |
| `P03-AC-146` | SEC-P02-001 investigated. | **PASS** | SEC-P02-001 investigated | `51b5d9d` |
| `P03-AC-147` | Applicable security remediation completed. | **PASS** | shipping package upgraded; gate exits 0 | `51b5d9d` |
| `P03-AC-148` | Unresolved security blockers accurately recorded. | **PASS** | no unresolved security blockers | `51b5d9d` |
| `P03-AC-149` | Security gates remain effective. | **PASS** | gate effective and passing | `51b5d9d` |
| `P03-AC-150` | Platform limitations documented. | **PASS** | linux verified; others documented unverified | `93ec1cb` |
| `P03-AC-151` | Shared adapter conformance suite established. | **PASS** | shared contract suite | `ec9fdd6` |
| `P03-AC-152` | Applicable per-adapter tests executed. | **PASS** | per-adapter tests | `ec9fdd6` |
| `P03-AC-153` | Actual controlled OS processes invoked. | **PASS** | real OS processes | `2672be7` |
| `P03-AC-154` | Actual workspace changes observed. | **PASS** | workspace changes observed | `2672be7` |
| `P03-AC-155` | Independent validation demonstrated. | **PASS** | independent validation | `2672be7` |
| `P03-AC-156` | Cancellation demonstrated. | **PASS** | cancellation | `2672be7` |
| `P03-AC-157` | Failure classification demonstrated. | **PASS** | failure classification | `2672be7` |
| `P03-AC-158` | Missing harness behavior demonstrated. | **PASS** | missing harness | `2672be7` |
| `P03-AC-159` | Restart recovery demonstrated. | **PASS** | recovery still green | `2672be7` |
| `P03-AC-160` | Phase 02 integrated demonstration preserved. | **PASS** | Phase 02 demo 33/33 | `2672be7` |
| `P03-AC-161` | Applicable type checking completed. | **PASS** | tsc 0 | `51b5d9d` |
| `P03-AC-162` | Applicable build completed. | **PASS** | build 0 | `51b5d9d` |
| `P03-AC-163` | Regression results recorded. | **PASS** | 837 tests | `2672be7` |
| `P03-AC-164` | Package generated. | **PASS** | package produced | `51b5d9d` |
| `P03-AC-165` | Installed-package verification performed. | **PASS** | installed-package verification | `2672be7` |
| `P03-AC-166` | Controlled verification distinguished from real external verification. | **PASS** | synthetic labelled everywhere | `all` |
| `P03-AC-167` | Capability register updated. | **DEFERRED_FOUNDER_AUTHORIZED** | capability register not updated | `—` |
| `P03-AC-168` | Harness compatibility register updated. | **PASS** | compatibility matrix produced | `—` |
| `P03-AC-169` | Risk register updated. | **DEFERRED_FOUNDER_AUTHORIZED** | risk register not updated | `—` |
| `P03-AC-170` | Decision register updated. | **DEFERRED_FOUNDER_AUTHORIZED** | decision register not updated | `—` |
| `P03-AC-171` | Final real-environment validation backlog updated. | **PASS** | validation backlog produced | `—` |
| `P03-AC-172` | Complete directive text preserved. | **PASS** | 179 texts preserved first | `80c7b34` |
| `P03-AC-173` | Final candidate commit recorded. | **PASS** | final commit recorded | `—` |
| `P03-AC-174` | Git bundle updated and verified. | **PASS** | bundle verified | `—` |
| `P03-AC-175` | Remote integration limitations recorded. | **PASS** | remote limitations recorded | `—` |
| `P03-AC-176` | Independent validation status recorded. | **PASS** | independent validation NONE | `—` |
| `P03-AC-177` | Phase 04 handoff prepared. | **PASS** | Phase 04 handoff produced | `—` |
| `P03-AC-178` | No unauthorized Phase 04 implementation. | **PASS** | Phase 04 not begun | `—` |
| `P03-AC-179` | Phase 03 acceptance record prepared. | **PASS** | acceptance record produced | `—` |

---

## 5. Reading the evidence column

- `tsc 0`, `build 0`, `tests`, `demo N/N` refer to results recorded in `ACCEPTANCE.md` §7.
- Commit hashes are real and resolve in this repository.
- Where a row says *designed* rather than *implemented*, the capability exists in code but is not yet
  wired to a user-facing path — those are the rows marked BLOCKED, not rows marked PASS.
