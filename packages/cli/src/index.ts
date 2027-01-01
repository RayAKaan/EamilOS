#!/usr/bin/env node

import { Command } from 'commander';
import { initEamilOS, formatError as humanizeError } from './core/index.js';
import { init } from './commands/init.js';
import { run } from './commands/run.js';
import { status } from './commands/status.js';
import { list } from './commands/list.js';
import { helpCommand } from './commands/help.js';
import { versionCommand } from './commands/version.js';
import { doctorCommand } from './commands/doctor.js';
import { validateCommand } from './commands/validate.js';
import { welcomeCommand, markFirstRunComplete } from './commands/welcome.js';
import { setupCommand } from './commands/setup.js';
import { pluginsCommand } from './commands/plugins.js';
import { helloCommand } from './commands/hello.js';
import { hiCommand } from './commands/hi.js';
import { registerAgentsCommand } from './commands/agents.js';
import { registerCostCommand } from './commands/cost.js';
import { registerResourcesCommand } from './commands/resources.js';
import { registerContinuityCommand } from './commands/continuity.js';
import { registerDecisionsCommand } from './commands/decisions.js';
import { registerHistoryCommand } from './commands/history.js';
import { connectCommand } from './commands/connect.js';
import { workerStartCommand } from './commands/worker.js';
import { registerMissionCommand } from './commands/mission.js';
import { registerCoordinationCommand } from './commands/coordination.js';
import { registerIntelligenceCommand } from './commands/intelligence.js';
import { graphShow, graphVerify, graphWhy } from './commands/graph.js';
import { studioServe } from './commands/studio.js';
import { workflowApprovalDecision, workflowApprovals, workflowCreateFromTemplate, workflowExport, workflowExportSkill, workflowImport, workflowImportSkill, workflowImportSkillBundle, workflowInspect, workflowPlan, workflowPublish, workflowResume, workflowRun, workflowSkillAdopt, workflowSkillDelete, workflowSkills, workflowTemplates, workflowValidate } from './commands/workflow.js';
import { registerLoopCommand } from './commands/loop.js';
import { createMultiAgentCommands } from './multi-agent/index.js';
import { detectAllProviders, selectBestProvider } from './detection/detectProviders.js';
import { readFile } from 'fs/promises';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

/** Accumulates repeatable CLI options (--accept a --accept b). */
function collect(value: string, previous: string[]): string[] {
  return [...previous, value];
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgPath = resolve(__dirname, '../package.json');
const pkg = JSON.parse(await readFile(pkgPath, 'utf-8'));
const EAMILOS_VERSION = pkg.version || '1.0.0';

const program = new Command();

async function detectAndShowProviders(): Promise<void> {
  const { default: chalk } = await import('chalk');
  
  try {
    const providers = await detectAllProviders();
    const best = selectBestProvider(providers);
    
    // Show detection results
    console.log('\n' + chalk.cyan('Detected providers:'));
    console.log('');
    
    for (const p of providers) {
      if (p.available) {
        console.log(chalk.green('✅') + ` ${p.name}`);
      } else {
        console.log(chalk.red('❌') + ` ${p.name} (${p.reason})`);
      }
    }
    
    console.log('');
    
    if (best) {
      console.log(chalk.green('✔') + ` Using ${best.name}`);
      console.log(chalk.dim('Run: eamilos run "your task"'));
    } else {
      console.log(chalk.yellow('⚠') + ' No AI providers found.');
      console.log(chalk.dim('\nTo get started:'));
      console.log('  npm install -g @anthropic-ai/claude-cli');
      console.log('  OR');
      console.log('  https://ollama.ai');
    }
    
    console.log('');
  } catch {
    // Silent fail - don't block UI launch
  }
}

async function launchUI(args: string[]) {
  const { spawn } = await import('child_process');
  const path = await import('path');
  const { fileURLToPath } = await import('url');
  
  const __filename = fileURLToPath(import.meta.url);
  const cliUiPath = path.resolve(path.dirname(__filename), 'eamilos-ui.js');
  const rootDir = process.cwd();
  spawn('node', [cliUiPath, ...args], { stdio: 'inherit', cwd: rootDir });
}

program
  .name('eamilos')
  .description('EamilOS — AI Execution Kernel')
  .version(EAMILOS_VERSION)
  .action(async () => {
    await launchUI(process.argv.slice(2));
  });

program
  .command('init')
  .description('Initialize EamilOS configuration')
  .action(async () => {
    try {
      await init();
    } catch (error) {
      handleFatalError(error);
    }
  });

program
  .command('welcome')
  .description('Show welcome message and auto-setup')
  .option('--skip', 'Skip auto-setup', false)
  .action(async (options) => {
    try {
      await welcomeCommand({ skip: options.skip });
      if (!options.skip) {
        await markFirstRunComplete();
      }
    } catch (error) {
      handleFatalError(error);
    }
  });

program
  .command('setup')
  .description('Interactive guided setup wizard')
  .option('--provider <name>', 'Provider to use (ollama, openai, anthropic)')
  .option('--model <name>', 'Model to use')
  .option('--force', 'Overwrite existing configuration', false)
  .action(async (options) => {
    try {
      await setupCommand({
        provider: options.provider,
        model: options.model,
        force: options.force === true,
      });
    } catch (error) {
      handleFatalError(error);
    }
  });

program
  .command('doctor')
  .description('Diagnose system health and fix issues')
  .option('--fix', 'Attempt auto-repairs', false)
  .option('--verbose', 'Show detailed output', false)
  .action(async (options) => {
    try {
      await doctorCommand({ fix: options.fix, verbose: options.verbose });
    } catch (error) {
      handleFatalError(error);
    }
  });

program
  .command('ui')
  .description('Launch interactive TUI')
  .action(async () => {
    try {
      const { spawn } = await import('child_process');
      const path = await import('path');
      const { fileURLToPath } = await import('url');
      const __filename = fileURLToPath(import.meta.url);
      const cliUiPath = path.resolve(path.dirname(__filename), 'eamilos-ui.js');
      spawn('node', [cliUiPath], { stdio: 'inherit' });
    } catch (error) {
      handleFatalError(error);
    }
  });

program
  .command('validate')
  .description('Validate configuration file')
  .option('--config <path>', 'Path to config file')
  .option('--verbose', 'Show detailed output', false)
  .action(async (options) => {
    try {
      const valid = await validateCommand({ config: options.config, verbose: options.verbose });
      // EAM-P01-DEF-003: surface validation outcome in the exit status so
      // scripts and CI can gate on it.
      if (!valid) process.exitCode = 1;
    } catch (error) {
      handleFatalError(error);
    }
  });

program
  .command('run <goal>')
  .description('Run a new project with the given goal')
  .option('-t, --template <template>', 'Project template to use')
  .option('-c, --constraints <constraints...>', 'Additional constraints')
  .option('-b, --budget <budget>', 'Budget limit in USD', (val) => parseFloat(val))
  .option('--model <name>', 'Override model selection')
  .option('--provider <name>', 'Override provider')
  .option('--agent <name>', 'Preferred agent. With --mission require this exact harness ID (e.g. opencode)')
  .option('--strategy <name>', 'Execution strategy (single, single-fallback, fallback, swarm, manual)', 'single-fallback')
  .option('--mode <name>', 'Agent mode (communication, execution)', 'communication')
  .option('--swarm', 'Shorthand for --strategy swarm', false)
  .option('--output <dir>', 'Output directory')
  .option('--debug', 'Show detailed output')
  .option('--ephemeral', 'Run without writing config to disk')
  .option('--mission', 'Run through the Phase 12 mission/control-plane runtime')
  .option('--new-mission', 'Start a new mission revision even if this workspace and objective are already recorded')
  .option('--allow-concurrent', 'Run alongside an existing mission on the same objective, as a distinct attempt')
  .option('--plan', 'Require planning before execution (needs an intelligence provider); without it the objective runs as a single task')
  .option('--accept <criterion>', 'Verifiable acceptance criterion, repeatable (e.g. file_exists:out.txt)', collect, [])
  .action(async (goal: string, options) => {
    try {
      const runOptions = {
        ...options,
        strategy: options.swarm ? 'swarm' : options.strategy || 'single-fallback',
        // §B.4 — commander exposes these as newMission/allowConcurrent; name them explicitly so the
        // identity decision is visible at the call site rather than relying on spread.
        newMission: options.newMission === true,
        allowConcurrent: options.allowConcurrent === true,
      };
      if (options.mission) {
        await run(undefined, goal, runOptions);
      } else {
        const eamilos = await initEamilOS();
        await run(eamilos, goal, runOptions);
      }
    } catch (error) {
      handleFatalError(error, options.debug === true);
    }
  });

program
  .command('benchmark')
  .description('Test and rank available models')
  .option('--model <name>', 'Test specific model')
  .option('--verbose', 'Show detailed output')
  .option('--output <file>', 'Save results to file')
  .action(async (options) => {
    try {
      const { benchmarkCommand } = await import('./core/index.js');
      await benchmarkCommand({
        model: options.model,
        verbose: options.verbose,
        output: options.output,
      });
    } catch (error) {
      handleFatalError(error, options.verbose === true);
    }
  });

const pluginsCmd = program
  .command('plugins')
  .description('Manage plugins');

pluginsCmd
  .command('list')
  .description('List installed plugins')
  .action(async () => {
    try {
      await pluginsCommand('list', {});
    } catch (error) {
      handleFatalError(error);
    }
  });

pluginsCmd
  .command('install <source>')
  .description('Install a plugin from path or URL')
  .action(async (source: string) => {
    try {
      await pluginsCommand('install', { source });
    } catch (error) {
      handleFatalError(error);
    }
  });

pluginsCmd
  .command('remove <pluginId>')
  .description('Remove an installed plugin')
  .action(async (pluginId: string) => {
    try {
      await pluginsCommand('remove', { pluginId });
    } catch (error) {
      handleFatalError(error);
    }
  });

pluginsCmd
  .command('info <pluginId>')
  .description('Show plugin details')
  .action(async (pluginId: string) => {
    try {
      await pluginsCommand('info', { pluginId });
    } catch (error) {
      handleFatalError(error);
    }
  });

pluginsCmd
  .command('health')
  .description('Check plugin health status')
  .action(async () => {
    try {
      await pluginsCommand('health', {});
    } catch (error) {
      handleFatalError(error);
    }
  });

program
  .command('status [project]')
  .description('Show project status')
  .action(async (projectId?: string) => {
    try {
      const eamilos = await initEamilOS();
      await status(eamilos, projectId);
      eamilos.shutdown();
      process.exit(0);
    } catch (error) {
      handleFatalError(error);
    }
  });

program
  .command('list')
  .description('List all projects')
  .action(async () => {
    try {
      const eamilos = await initEamilOS();
      await list(eamilos);
      eamilos.shutdown();
      process.exit(0);
    } catch (error) {
      handleFatalError(error);
    }
  });

program
  .command('pause <project>')
  .description('Pause a project')
  .action(async (projectId: string) => {
    try {
      const eamilos = await initEamilOS();
      await eamilos.pauseProject(projectId);
      console.log('Project paused');
      eamilos.shutdown();
      process.exit(0);
    } catch (error) {
      handleFatalError(error);
    }
  });

program
  .command('resume <project>')
  .description('Resume a paused project')
  .action(async (projectId: string) => {
    try {
      const eamilos = await initEamilOS();
      await eamilos.resumeProject(projectId);
      console.log('Project resumed');
      eamilos.shutdown();
      process.exit(0);
    } catch (error) {
      handleFatalError(error);
    }
  });

program
  .command('cancel <project>')
  .description('Cancel a project')
  .action(async (projectId: string) => {
    try {
      const eamilos = await initEamilOS();
      await eamilos.cancelProject(projectId);
      console.log('Project cancelled');
      eamilos.shutdown();
      process.exit(0);
    } catch (error) {
      handleFatalError(error);
    }
  });

program
  .command('retry <project>')
  .description('Retry failed tasks in a project')
  .action(async (projectId: string) => {
    try {
      const eamilos = await initEamilOS();
      const count = eamilos.retryFailedTasks(projectId);
      console.log(`Retried ${count} failed tasks`);
      eamilos.shutdown();
      process.exit(0);
    } catch (error) {
      handleFatalError(error);
    }
  });

program
  .command('help')
  .description('Show help information')
  .action(() => {
    helpCommand(EAMILOS_VERSION);
  });

program
  .command('version')
  .description('Show version information')
  .action(() => {
    versionCommand(EAMILOS_VERSION);
  });

program
  .command('hello [name]')
  .description('Display a greeting with system info')
  .action(async (name?: string) => {
    try {
      await helloCommand(name);
    } catch (error) {
      handleFatalError(error);
    }
  });

program
  .command('hi [name]')
  .description('Display a greeting with system info')
  .action(async (name?: string) => {
    try {
      await hiCommand(name);
    } catch (error) {
      handleFatalError(error);
    }
  });

program.addCommand(createMultiAgentCommands());

  registerAgentsCommand(program);
  registerCostCommand(program);
  registerResourcesCommand(program);
  registerContinuityCommand(program);
  registerDecisionsCommand(program);
  registerHistoryCommand(program);
  registerMissionCommand(program);
  registerCoordinationCommand(program);
  registerIntelligenceCommand(program);
  registerLoopCommand(program);

  const graphCommand = program.command('graph').description('Inspect the Cognitive Execution Graph');
  graphCommand.command('show <missionId>').option('--json', 'Output JSON').action(async (missionId: string, options: { json?: boolean }) => {
    try { await graphShow(missionId, options); } catch (error) { handleFatalError(error); }
  });
  graphCommand.command('verify <missionId>').option('--json', 'Output JSON').action(async (missionId: string, options: { json?: boolean }) => {
    try { await graphVerify(missionId, options); } catch (error) { handleFatalError(error); }
  });
  const workflowCommand = program
    .command('workflow')
    .description('Plan, run and inspect AUTHORED workflows (Phase 08). Not the same as `graph`, which projects mission state.');
  workflowCommand
    .command('import <file>')
    .description('Store a graph document from a JSON file')
    .option('--json', 'Output JSON')
    .action(async (file: string, options: { json?: boolean }) => {
      try { await workflowImport(file, options); } catch (error) { handleFatalError(error); }
    });
  workflowCommand
    .command('export <revisionId> <file>')
    .description('Export a content-addressed portable workflow bundle without execution state')
    .option('--json', 'Output JSON')
    .action(async (revisionId: string, file: string, options: { json?: boolean }) => {
      try { await workflowExport(revisionId, file, options); } catch (error) { handleFatalError(error); }
    });
  workflowCommand
    .command('validate <graphId>')
    .description('Validate a stored graph')
    .option('--json', 'Output JSON')
    .action(async (graphId: string, options: { json?: boolean }) => {
      try { await workflowValidate(graphId, options); } catch (error) { handleFatalError(error); }
    });
  workflowCommand
    .command('publish <graphId>')
    .description('Publish an immutable, content-addressed revision')
    .option('--json', 'Output JSON')
    .action(async (graphId: string, options: { json?: boolean }) => {
      try { await workflowPublish(graphId, options); } catch (error) { handleFatalError(error); }
    });
  workflowCommand
    .command('import-skill <locator>')
    .description('Import a skill folder (digest-verified)')
    .option('--json', 'Output JSON')
    .action(async (locator: string, options: { json?: boolean }) => {
      try { await workflowImportSkill(locator, options); } catch (error) { handleFatalError(error); }
    });
  workflowCommand
    .command('skill-adopt <skillId> <revisionId>')
    .description('Set the default attached revision without mutating pinned graphs')
    .option('--json', 'Output JSON')
    .action(async (skillId: string, revisionId: string, options: { json?: boolean }) => {
      try { await workflowSkillAdopt(skillId, revisionId, options); } catch (error) { handleFatalError(error); }
    });
  workflowCommand
    .command('skill-delete <skillId>')
    .description('Delete an unreferenced skill (requires --yes)')
    .option('--yes', 'Confirm deletion after checking all pinned graph revisions')
    .option('--json', 'Output JSON')
    .action(async (skillId: string, options: { yes?: boolean; json?: boolean }) => {
      try { await workflowSkillDelete(skillId, { confirmed: options.yes, json: options.json }); } catch (error) { handleFatalError(error); }
    });
  workflowCommand
    .command('skill-import <file>')
    .description('Import a digest-verified portable skill revision bundle')
    .option('--json', 'Output JSON')
    .action(async (file: string, options: { json?: boolean }) => {
      try { await workflowImportSkillBundle(file, options); } catch (error) { handleFatalError(error); }
    });
  workflowCommand
    .command('skill-export <skillId> <revisionId> <file>')
    .description('Export one immutable skill revision without local source paths')
    .option('--json', 'Output JSON')
    .action(async (skillId: string, revisionId: string, file: string, options: { json?: boolean }) => {
      try { await workflowExportSkill(skillId, revisionId, file, options); } catch (error) { handleFatalError(error); }
    });
  workflowCommand
    .command('plan <revisionId>')
    .option('--json', 'Output JSON')
    .action(async (revisionId: string, options: { json?: boolean }) => {
      try { await workflowPlan(revisionId, options); } catch (error) { handleFatalError(error); }
    });
  workflowCommand
    .command('run')
    .description('Start a pinned revision and drive it through the mission runtime')
    .option('--revision <id>', 'Pinned graph revision (grev_…)')
    .option('--key <key>', 'Idempotency key; the same key never starts a second mission')
    .option('--workspace <dir>', 'Workspace root', process.cwd())
    .option('--allow-command <executable>', 'Explicitly authorize a command.run executable (repeatable)', (value: string, previous: string[]) => [...previous, value], [])
    .option('--allow-interpreter <executable>', 'Separately authorize broad shell/interpreter execution (repeatable)', (value: string, previous: string[]) => [...previous, value], [])
    .option('--json', 'Output JSON')
    .action(async (options: { revision?: string; key?: string; workspace?: string; allowCommand?: string[]; allowInterpreter?: string[]; json?: boolean }) => { try { await workflowRun({ ...options, permissions: options.allowCommand, elevatedPermissions: options.allowInterpreter }); } catch (error) { handleFatalError(error); } });
  workflowCommand
    .command('approvals <graphExecutionId>')
    .description('List the authoritative approval requests for a graph execution')
    .option('--json', 'Output JSON')
    .action(async (graphExecutionId: string, options: { json?: boolean }) => {
      try { await workflowApprovals(graphExecutionId, options); } catch (error) { handleFatalError(error); }
    });
  for (const [verb, decision] of [['approve', 'approved'], ['reject', 'rejected']] as const) {
    workflowCommand
      .command(`${verb} <approvalId>`)
      .description(`${verb === 'approve' ? 'Approve' : 'Reject'} one exact pending graph approval`)
      .requiredOption('--reason <text>', 'Decision rationale')
      .requiredOption('--approval-revision <number>', 'Current approval revision (optimistic concurrency)', (value: string) => Number(value))
      .option('--actor <name>', 'Decision actor', 'local-user')
      .option('--json', 'Output JSON')
      .action(async (approvalId: string, options: { reason: string; approvalRevision: number; actor?: string; json?: boolean }) => {
        try { await workflowApprovalDecision(approvalId, decision, options); } catch (error) { handleFatalError(error); }
      });
  }
  workflowCommand
    .command('resume <graphExecutionId> <nodeId>')
    .description('Record an explicit continuation decision for a pinned wait node')
    .option('--workspace <dir>', 'Bound workspace directory')
    .option('--json', 'Output JSON')
    .action(async (graphExecutionId: string, nodeId: string, options: { workspace?: string; json?: boolean }) => {
      try { await workflowResume(graphExecutionId, nodeId, options); } catch (error) { handleFatalError(error); }
    });
  workflowCommand
    .command('inspect <graphExecutionId>')
    .description('Show a durable graph-execution record')
    .option('--json', 'Output JSON')
    .action(async (graphExecutionId: string, options: { json?: boolean }) => {
      try { await workflowInspect(graphExecutionId, options); } catch (error) { handleFatalError(error); }
    });
  workflowCommand
    .command('templates')
    .description('List validated built-in workflow templates')
    .option('--json', 'Output JSON')
    .action(async (options: { json?: boolean }) => {
      try { await workflowTemplates(options); } catch (error) { handleFatalError(error); }
    });
  workflowCommand
    .command('template <templateId>')
    .description('Create a new editable graph draft from a validated template')
    .option('--name <name>', 'Draft display name')
    .option('--json', 'Output JSON')
    .action(async (templateId: string, options: { name?: string; json?: boolean }) => {
      try { await workflowCreateFromTemplate(templateId, options); } catch (error) { handleFatalError(error); }
    });
  workflowCommand
    .command('skills')
    .description('Search the local skill library')
    .option('--search <query>', 'Search names, descriptions and tags')
    .option('--json', 'Output JSON')
    .action(async (options: { search?: string; json?: boolean }) => {
      try { await workflowSkills(options); } catch (error) { handleFatalError(error); }
    });
  workflowCommand
    .command('skill <skillId>')
    .description('Inspect a skill and its immutable revisions')
    .option('--json', 'Output JSON')
    .action(async (skillId: string, options: { json?: boolean }) => {
      try { await workflowSkills({ skillId, ...options }); } catch (error) { handleFatalError(error); }
    });

  graphCommand.command('why <missionId> <taskId>').option('--json', 'Output JSON').action(async (missionId: string, taskId: string, options: { json?: boolean }) => {
    try { await graphWhy(missionId, taskId, options); } catch (error) { handleFatalError(error); }
  });

  program
    .command('studio')
    .description('Open the local EamilOS Studio graph and skill authoring surface')
    .option('--port <port>', 'Port to bind on loopback', '4317')
    .option('--json', 'Print the bound URL as JSON')
    .action(async (options: { port?: string; json?: boolean }) => {
      try { await studioServe(options); } catch (error) { handleFatalError(error); }
    });

  program
    .command('connect [address]')
    .description('Connect to a worker node (direct address or --tailscale for auto-discovery)')
    .option('-k, --key <key>', 'Network shared key (or set EAMILOS_NETWORK_KEY)')
    .option('-n, --name <name>', 'Worker display name')
    .option('--tailscale', 'Auto-discover workers via Tailscale')
    .action(async (address?: string, opts?: { key?: string; name?: string; tailscale?: boolean }) => {
      try {
        await connectCommand({ address, key: opts?.key, name: opts?.name, tailscale: opts?.tailscale });
      } catch (error) {
        handleFatalError(error);
      }
    });

  program
    .command('worker')
    .description('Start a worker node that accepts remote tasks')
    .option('-p, --port <port>', 'Port to listen on', '7890')
    .option('-k, --key <key>', 'Network shared key (or set EAMILOS_NETWORK_KEY)')
    .action(async (opts?: { port?: string; key?: string }) => {
      try {
        await workerStartCommand({ port: opts?.port ? parseInt(opts.port) : undefined, key: opts?.key });
      } catch (error) {
        handleFatalError(error);
      }
    });

  program.parse(process.argv);

function handleFatalError(error: unknown, debug = false): void {
  if (debug) {
    console.error(error);
  } else {
    console.log(humanizeError(error));
  }
  process.exit(1);
}
