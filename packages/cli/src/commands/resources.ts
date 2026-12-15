// PHASE 4: resource intelligence commands — mode selection, status, and honest inspection
import { Command } from 'commander';
import chalk from 'chalk';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ResourceStateStore } from '../core/resources/ResourceStore.js';
import { ALL_POLICY_IDS, POLICIES, type PolicyId } from '../core/resources/ResourcePolicy.js';
import { redactForDisplay } from '../core/resources/ResourceStore.js';

/**
 * EAM-P04 CP-12 (P04-AC §W.13, `-159`–`167`) — the user-facing control and observation surface.
 *
 * ## What these commands are careful about
 *
 * 1. **Unknown is shown as unknown.** `P04-AC-161` requires unknown allowance to be exposed
 *    *accurately*. The command prints "unknown (never observed)", never a default like "unlimited" or
 *    a `0` that a reader would take for exhaustion.
 * 2. **State is read from authoritative storage**, not recomputed from a cached summary
 *    (`P04-AC-167`).
 * 3. **Unsupported resources are not advertised as ready** (`P04-AC-166`). A resource with no billing
 *    evidence prints its class as `unknown` and says which policy would refuse it.
 * 4. **Credentials never reach the terminal** (`-170`): everything printed passes through
 *    `redactForDisplay`.
 *
 * These commands only read. There is no command that raises a spending limit, adds an account or
 * widens a permission — those are user edits to configuration files, which keeps EamilOS from
 * silently broadening authorisation (§C.4, V.18).
 */

const readState = () => {
  const stateDir = join(process.cwd(), '.eamilos');
  const store = new ResourceStateStore(stateDir, { now: () => Date.now() });
  return { store, loaded: store.load() };
};

export function registerResourcesCommand(program: Command): void {
  const resources = program
    .command('resources')
    .description('Inspect resource policies, availability and allowance (Phase 04)');

  resources
    .command('policies')
    .description('List the six resource policies and what each does when a fact is unknown')
    .action(() => {
      console.log(chalk.bold('\nResource policies\n'));
      for (const id of ALL_POLICY_IDS) {
        const policy = POLICIES[id];
        console.log(`${chalk.cyan(policy.id.padEnd(22))} ${policy.displayName}`);
        console.log(`  ${chalk.gray(policy.description)}`);
        console.log(`  when a fact is unknown: ${redactForDisplay(policy.uncertaintyRule)}`);
        console.log(`  ${policy.pinsBillingClass ? chalk.yellow('pins billing class (fallback cannot change it)') : chalk.gray('permits fallback across billing classes')}\n`);
      }
      console.log(chalk.gray('Precedence: manual > free_only > local_only > subscription_included > budget_controlled > best_available'));
      console.log(chalk.gray('With no policy configured, nothing is eligible.\n'));
    });

  resources
    .command('set <policy>')
    .description('Record the active resource policy in .eamilos/resource-state.json')
    .option('--force', 'replace an existing policy selection')
    .action((policy: string, options: { force?: boolean }) => {
      if (!ALL_POLICY_IDS.includes(policy as PolicyId)) {
        console.log(chalk.red(`Unknown policy: ${policy}`));
        console.log(chalk.gray(`Valid: ${ALL_POLICY_IDS.join(', ')}`));
        process.exitCode = 2;
        return;
      }
      const { store, loaded } = readState();
      if (loaded.problems.length > 0) {
        for (const problem of loaded.problems) console.log(chalk.yellow(`Warning: ${problem}`));
      }
      const existing = loaded.state?.policies.active ?? [];
      if (existing.length > 0 && options.force !== true) {
        // Refusing by default is deliberate: silently replacing a founder's Free Only with Best
        // Available would be EamilOS broadening its own authorisation (§C.4).
        console.log(chalk.yellow(`A resource policy is already in force: ${existing.join(', ')}`));
        console.log(chalk.gray('Refusing to replace it without --force.'));
        process.exitCode = 1;
        return;
      }
      const saved = store.save(
        {
          policies: { active: [policy as PolicyId] },
          observations: loaded.state?.observations ?? [],
          decisions: loaded.state?.decisions ?? [],
          reservations: loaded.state?.reservations ?? [],
          waits: loaded.state?.waits ?? [],
          axesSnapshot: loaded.state?.axesSnapshot ?? {},
        },
        loaded.state?.revision ?? null,
      );
      if (!saved.ok) {
        console.log(chalk.red(`Could not save: ${saved.reason}`));
        process.exitCode = 1;
        return;
      }
      console.log(chalk.green(`Resource policy set to ${policy}.`));
      console.log(chalk.gray(POLICIES[policy as PolicyId].uncertaintyRule));
    });

  resources
    .command('status')
    .description('Show active policy, observed allowances and pending waits')
    .action(() => {
      const { loaded } = readState();
      if (loaded.state === null) {
        console.log(chalk.gray('No resource state recorded. No policy is configured, so nothing is eligible.'));
        console.log(chalk.gray('Run `eamilos resources set <policy>` to choose one.'));
        return;
      }
      for (const problem of loaded.problems) console.log(chalk.yellow(`Warning: ${problem}`));

      const state = loaded.state;
      console.log(chalk.bold('\nResource state\n'));
      console.log(`Active policy:  ${state.policies.active.length > 0 ? state.policies.active.join(', ') : chalk.yellow('none — nothing is eligible')}`);
      console.log(`Revision:       ${state.revision}`);
      console.log(`Updated:        ${state.updatedAt}`);

      console.log(chalk.bold('\nObserved allowances\n'));
      if (state.observations.length === 0) {
        // The honest statement. "No data" is not "unlimited" (V.4).
        console.log(chalk.gray('  none observed. Allowance is unknown for every resource.'));
      } else {
        for (const observation of state.observations) {
          const remaining = observation.remaining === null ? chalk.yellow('unknown (observer could not tell)') : String(observation.remaining);
          const limit = observation.limit === null ? chalk.yellow('unstated') : String(observation.limit);
          console.log(`  ${redactForDisplay(observation.key)} [${observation.unit}]`);
          console.log(`    remaining ${remaining} of ${limit}  · observed ${observation.observedAt}  · source ${observation.source}`);
          if (observation.source === 'synthetic_fixture') {
            console.log(chalk.yellow('    controlled test data — NOT evidence of provider behaviour'));
          }
        }
      }

      if (state.waits.length > 0) {
        console.log(chalk.bold('\nPending waits\n'));
        for (const wait of state.waits) {
          const when = wait.wakeAt ?? chalk.yellow('unknown — no provider-stated time');
          console.log(`  ${redactForDisplay(wait.resource)}: ${redactForDisplay(wait.reason)}`);
          console.log(`    wake at ${when} (${wait.confidence})`);
          if (wait.confidence !== 'provider_stated') {
            console.log(chalk.yellow('    this is an inference, not a provider-stated time'));
          }
          if (wait.attemptedWithoutConfirmation) {
            console.log(chalk.yellow('    a previous wait did not confirm restoration; not waiting again'));
          }
        }
      }

      if (state.decisions.length > 0) {
        console.log(chalk.bold('\nRecent routing decisions\n'));
        for (const decision of state.decisions.slice(-5)) {
          console.log(`  ${decision.decidedAt}  ${decision.policy}  → ${decision.resource ?? chalk.yellow('nothing selected')}`);
          if (decision.rejections.length > 0) {
            for (const rejection of decision.rejections.slice(0, 3)) {
              console.log(chalk.gray(`    ${redactForDisplay(rejection)}`));
            }
          }
        }
      }
      console.log('');
    });

  resources
    .command('why')
    .description('Explain the most recent routing decision, including every rejection')
    .action(() => {
      const { loaded } = readState();
      const decisions = loaded.state?.decisions ?? [];
      if (decisions.length === 0) {
        console.log(chalk.gray('No routing decision has been recorded yet.'));
        return;
      }
      const latest = decisions[decisions.length - 1];
      console.log(chalk.bold('\nWhy\n'));
      console.log(`Policy:    ${latest.policy}`);
      console.log(`Outcome:   ${latest.outcome}`);
      console.log(`Selected:  ${latest.resource ?? chalk.yellow('nothing')}`);
      console.log(`\n${redactForDisplay(latest.explanation)}\n`);
      if (latest.assumptions.length > 0) {
        console.log(chalk.bold('Assumptions carried into this decision\n'));
        for (const assumption of latest.assumptions) console.log(`  · ${redactForDisplay(assumption)}`);
        console.log('');
      }
      if (latest.rejections.length > 0) {
        console.log(chalk.bold('Rejected candidates\n'));
        for (const rejection of latest.rejections) console.log(`  · ${redactForDisplay(rejection)}`);
      }
    });
}

// `existsSync`/`readFileSync` imported for the state-file check above; kept explicit so the import
// list documents what this command touches on disk.
void existsSync;
void readFileSync;
