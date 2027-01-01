# MD-018 L3 · Real agent execution

Engineering submission from main `a024505` after PR #92. The queue names L3 as the real agent execution path. The standalone launch plan is absent, so this handoff defines the tested scope explicitly. No founder acceptance or release is asserted.

## Operator contract

Use an authorized agent in a disposable project. A real configured account can consume quota. Choose a fresh output path because a file existence check alone cannot establish authorship.

```sh
eamilos run "Write hello to greeting.txt" --mission --agent opencode --accept file_exists:greeting.txt
eamilos mission run "Write hello to greeting.txt" --dir . --agent opencode --accept file_exists:greeting.txt --json
```

These are alternative entry points. The second uses startup recovery and can place output in an isolated Git worktree. Use a clean repository and inspect mission status before integrating any changes. Repeat --accept for additional criteria. An explicit ID is required to match the registered harness exactly. Omit --agent for normal selection. A missing or unavailable pin blocks dispatch. Do not use EAMILOS_MISSION_DISPATCH=off as a sandbox.

Both entry points persist requiredHarnessId on the mission and use the existing scheduler, resource checks and verifier. Execution-mode headless argv launches close stdin after delivering arguments. Interactive stdin is unchanged. Successful process exit alone cannot establish completion. The dispatch-off JSON policy inspection path retains its previous status behavior.

## Verification and limits

- L5 Linux, OpenCode 1.17.13. From the repo root run npm ci, npm run build, then python3 scripts/l3-opencode-smoke.py on POSIX. The installed executable receives a goal and uses its write tool against an isolated temporary project. A loopback model fixture supplies deterministic tool instructions. The check requires the original goal, tool response, exact file contents, exit zero and VERIFIED_COMPLETE. Passed locally. Before the EOF change the launch timed out at 75 seconds.
- L5 CLI integration in mission-execution-view.test.ts uses a controlled OpenDots server. It checks refusal with another usable harness available, a pinned launch and repeatable acceptance criteria, plus a missing-output failure. HeadlessExecution.test.ts exercises a process that cannot produce output until stdin closes.
- Review the exact PR head for the Node 20/22 matrix. No hosted inference, model quality, paid account, or universal compatibility claim. Codex CLI refused to initialize its nested filesystem sandbox in this environment. That restriction was retained.
- L4 conversation switching remains separate. No merge, publication or later-phase work is included.
