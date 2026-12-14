/**
 * `eamilos workflow` — author, run and inspect authored workflows.
 *
 * Separate from `eamilos graph`, which inspects the *cognitive* execution graph (a read-only projection of mission
 * state). This command addresses the authored workflow graph from Phase 08. The names are close enough to be
 * confused, so the help text says which is which.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { GraphRuntime } from '../core/graph/execution/GraphRuntime.js';
import { validateGraph } from '../core/graph/GraphValidator.js';
import { importFolder } from '../core/graph/skills/SkillImporter.js';
import type { GraphDocument } from '../core/graph/types.js';
import { GraphStore } from '../core/graph/GraphStore.js';
import { instantiateGraphTemplate, listGraphTemplates } from '../core/graph/GraphTemplates.js';
import { compileRevision, renderPlan } from '../core/graph/GraphCompiler.js';
import { renderSkillSection, resolveSkills, describeDelivery } from '../core/graph/skills/SkillResolver.js';
import { SkillStore } from '../core/graph/skills/SkillStore.js';

export interface WorkflowCommandOptions {
  json?: boolean;
  workspace?: string;
  key?: string;
  revision?: string;
  search?: string;
  skillId?: string;
  name?: string;
  permissions?: string[];
  elevatedPermissions?: string[];
  reason?: string;
  actor?: string;
  approvalRevision?: number;
}

export async function workflowTemplates(options: WorkflowCommandOptions = {}): Promise<void> {
  const templates = listGraphTemplates();
  if (options.json) process.stdout.write(`${JSON.stringify(templates, null, 2)}\\n`);
  else for (const template of templates) process.stdout.write(`${template.id}  ${template.name} — ${template.description}\\n`);
}

export async function workflowCreateFromTemplate(templateId: string, options: WorkflowCommandOptions = {}): Promise<void> {
  const graph = instantiateGraphTemplate(templateId, { ...(options.name === undefined ? {} : { name: options.name }) });
  const validation = validateGraph(graph);
  if (!validation.valid) throw new Error(`built-in workflow template ${templateId} failed validation: ${validation.diagnostics.map((item) => item.code).join(', ')}`);
  new GraphStore().saveDraft(graph);
  if (options.json) process.stdout.write(`${JSON.stringify({ graphId: graph.id, templateId, nodes: graph.nodes.length, valid: true }, null, 2)}\\n`);
  else process.stdout.write(`Created ${templateId} as draft ${graph.id} (${graph.nodes.length} nodes).\\n`);
}

export async function workflowPlan(revisionId: string, options: WorkflowCommandOptions = {}): Promise<void> {
  const store = new GraphStore();
  const revision = store.loadRevision(revisionId);
  const plan = compileRevision(revision);
  if (options.json) {
    process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
    return;
  }
  process.stdout.write(`${renderPlan(plan)}\n`);
}

export async function workflowRun(options: WorkflowCommandOptions = {}): Promise<void> {
  const revisionId = options.revision;
  if (revisionId === undefined) {
    process.stderr.write('A pinned revision is required (--revision grev_…).\n');
    process.exitCode = 1;
    return;
  }
  if (options.key === undefined) {
    // Refusing here rather than generating a key: a random key makes a retried start create a second mission,
    // which is exactly what an idempotency key exists to prevent.
    process.stderr.write('An idempotency key is required (--key <value>) so a repeated start cannot duplicate a mission.\n');
    process.exitCode = 1;
    return;
  }

  const workspace = options.workspace ?? process.cwd();
  const runtime = new GraphRuntime();
  const start = await runtime.start({ revisionId, idempotencyKey: options.key, workspaceRoot: workspace, permissions: [
    ...(options.permissions ?? []).map((command) => `command.run:${command}`),
    ...(options.elevatedPermissions ?? []).map((command) => `command.run:elevated:${command}`),
  ] });

  if (!start.accepted) {
    if (options.json) {
      process.stdout.write(`${JSON.stringify(start, null, 2)}\n`);
    } else {
      process.stderr.write(`Refused to start: ${start.refusal?.reason}\n`);
      for (const line of start.refusal?.detail ?? []) process.stderr.write(`  - ${line}\n`);
    }
    process.exitCode = 1;
    return;
  }

  const summary = await runtime.run(start.graphExecutionId, { workingDir: workspace });

  if (options.json) {
    process.stdout.write(`${JSON.stringify({ start, summary }, null, 2)}\n`);
  } else {
    process.stdout.write(`Graph execution ${summary.graphExecutionId}\n`);
    process.stdout.write(`Mission          ${summary.missionId}\n`);
    process.stdout.write(`State            ${summary.state}\n`);
    process.stdout.write(`Passes           ${summary.passes}\n\n`);
    for (const task of summary.tasks) {
      const delivered = summary.skillDeliveries[task.nodeId];
      process.stdout.write(`  ${task.state.padEnd(18)} ${task.nodeId}\n`);
      for (const skill of delivered ?? []) process.stdout.write(`      skill: ${skill}\n`);
    }
    if (summary.blockedReason !== undefined) process.stdout.write(`\nBlocked: ${summary.blockedReason}\n`);
  }

  if (summary.state !== 'VERIFIED_COMPLETE') process.exitCode = 1;
}

export async function workflowApprovals(graphExecutionId: string, options: WorkflowCommandOptions = {}): Promise<void> {
  const approvals = new GraphRuntime().listApprovals(graphExecutionId);
  if (options.json) process.stdout.write(`${JSON.stringify({ approvals }, null, 2)}\\n`);
  else for (const item of approvals) process.stdout.write(`${item.approvalId}  ${item.status}  ${item.reason}  revision=${item.revision}\\n`);
}

export async function workflowApprovalDecision(approvalId: string, decision: 'approved' | 'rejected', options: WorkflowCommandOptions = {}): Promise<void> {
  if (!options.reason || !options.approvalRevision) throw new Error('--reason and --approval-revision are required for a scoped, optimistic approval decision');
  const approval = new GraphRuntime().decideApproval(approvalId, decision, options.actor ?? 'local-user', options.reason, options.approvalRevision);
  if (options.json) process.stdout.write(`${JSON.stringify({ approval }, null, 2)}\\n`);
  else process.stdout.write(`${approval.approvalId}  ${approval.status}  revision=${approval.revision}\\n`);
}

export async function workflowResume(graphExecutionId: string, nodeId: string, options: WorkflowCommandOptions = {}): Promise<void> {
  const runtime = new GraphRuntime();
  const summary = await runtime.resume(graphExecutionId, nodeId, { ...(options.workspace === undefined ? {} : { workingDir: options.workspace }) });
  if (options.json) process.stdout.write(`${JSON.stringify(summary, null, 2)}\\n`);
  else process.stdout.write(`Graph execution ${summary.graphExecutionId}: ${summary.state}\\n`);
  if (summary.state !== 'VERIFIED_COMPLETE' && summary.state !== 'WAITING') process.exitCode = 1;
}

export async function workflowInspect(graphExecutionId: string, options: WorkflowCommandOptions = {}): Promise<void> {
  const runtime = new GraphRuntime();
  const record = runtime.get(graphExecutionId);
  if (record === undefined) {
    process.stderr.write(`No graph execution '${graphExecutionId}'.\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`${JSON.stringify(record, null, 2)}\n`);
}

export async function workflowSkills(options: WorkflowCommandOptions = {}): Promise<void> {
  const store = new SkillStore();
  if (options.skillId !== undefined) {
    const skill = store.requireSkill(options.skillId);
    const revisions = skill.revisions.map((id) => store.getRevision(id));
    const result = { skill, revisions };
    if (options.json) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      return;
    }
    process.stdout.write(`${skill.displayName} (${skill.id})\n${skill.description}\nCurrent: ${skill.currentRevision}\n`);
    for (const revision of revisions) process.stdout.write(`  ${revision.id}  ${revision.metadata.name}  ${revision.files.length} file(s)\n`);
    return;
  }
  const list = options.search === undefined ? store.listSkills() : store.search(options.search);
  if (options.json) {
    process.stdout.write(`${JSON.stringify(list, null, 2)}\n`);
    return;
  }
  if (list.length === 0) {
    process.stdout.write(options.search ? `No skills match '${options.search}'.\n` : 'No skills imported.\n');
    return;
  }
  for (const skill of list) {
    process.stdout.write(`${skill.id}  ${skill.displayName}  current=${skill.currentRevision}\n`);
  }
}

export async function workflowExport(revisionId: string, file: string, options: WorkflowCommandOptions = {}): Promise<void> {
  const store = new GraphStore();
  const portable = store.exportPortable(revisionId);
  writeFileSync(file, `${portable}\\n`, { encoding: 'utf8', flag: 'wx' });
  if (options.json) process.stdout.write(`${JSON.stringify({ revisionId, file, format: 'eamilos.workflow', formatVersion: 1 })}\\n`);
  else process.stdout.write(`Exported ${revisionId} to ${file}\\n`);
}

export async function workflowImport(file: string, options: WorkflowCommandOptions = {}): Promise<void> {
  const source = readFileSync(file, 'utf8');
  const parsed = JSON.parse(source) as unknown;
  if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
    && (parsed as Record<string, unknown>).format === 'eamilos.workflow') {
    const revision = new GraphStore().importPortable(source);
    if (options.json) {
      process.stdout.write(`${JSON.stringify({ graphId: revision.graphId, revisionId: revision.id, nodes: revision.document.nodes.length, importedRevision: true }, null, 2)}\\n`);
    } else {
      process.stdout.write(`Imported portable workflow ${revision.id} (${revision.document.nodes.length} nodes).\\n`);
    }
    return;
  }
  const document = parsed as GraphDocument;
  const validation = validateGraph(document);
  if (!validation.valid) {
    if (options.json) {
      process.stdout.write(`${JSON.stringify(validation, null, 2)}\n`);
    } else {
      process.stderr.write(`Graph does not validate (${validation.errors} error(s)):\n`);
      for (const d of validation.diagnostics.filter((x) => x.severity === 'error')) {
        process.stderr.write(`  ${d.code} @ ${d.nodeId ?? '<graph>'}: ${d.message}\n`);
      }
    }
    process.exitCode = 1;
    return;
  }
  const store = new GraphStore();
  store.saveDraft(document);
  if (options.json) {
    process.stdout.write(`${JSON.stringify({ graphId: document.id, nodes: document.nodes.length, valid: true }, null, 2)}\n`);
  } else {
    process.stdout.write(`Stored graph ${document.id} (${document.nodes.length} nodes).\n`);
  }
}

export async function workflowValidate(graphId: string, options: WorkflowCommandOptions = {}): Promise<void> {
  const store = new GraphStore();
  const draft = store.loadDraft(graphId);
  if (draft === undefined) {
    process.stderr.write(`No graph '${graphId}' in the store.\n`);
    process.exitCode = 1;
    return;
  }
  const document = draft;
  const validation = validateGraph(document);
  if (options.json) {
    process.stdout.write(`${JSON.stringify(validation, null, 2)}\n`);
  } else {
    process.stdout.write(`Graph ${graphId}: ${validation.valid ? 'valid' : 'INVALID'} (${validation.errors} error(s), ${validation.warnings} warning(s))\n`);
    for (const d of validation.diagnostics) {
      process.stdout.write(`  ${d.severity.toUpperCase()} ${d.code} @ ${d.nodeId ?? '<graph>'}: ${d.message}${d.corrective === undefined ? '' : `\n      fix: ${d.corrective}`}\n`);
    }
  }
  if (!validation.valid) process.exitCode = 1;
}

export async function workflowPublish(graphId: string, options: WorkflowCommandOptions = {}): Promise<void> {
  const store = new GraphStore();
  const draft = store.loadDraft(graphId);
  if (draft === undefined) {
    process.stderr.write(`No graph '${graphId}' in the store.\n`);
    process.exitCode = 1;
    return;
  }
  const document = draft;
  const validation = validateGraph(document);
  if (!validation.valid) {
    process.stderr.write(`Refusing to publish an invalid graph (${validation.errors} error(s)).\n`);
    process.exitCode = 1;
    return;
  }
  const revision = store.publish(document);
  if (options.json) {
    process.stdout.write(`${JSON.stringify({ revisionId: revision.id, graphId: revision.graphId, pinnedAt: revision.pinnedAt }, null, 2)}\n`);
  } else {
    process.stdout.write(`Published ${revision.id}\n`);
  }
}

export async function workflowSkillAdopt(skillId: string, revisionId: string, options: WorkflowCommandOptions = {}): Promise<void> {
  const skill = new SkillStore().adoptRevision(skillId, revisionId);
  const result = { skillId, currentRevision: skill.currentRevision, revisions: skill.revisions };
  process.stdout.write(options.json ? `${JSON.stringify(result, null, 2)}\\n` : `Current revision for ${skillId} is now ${revisionId}\\n`);
}

export async function workflowSkillDelete(skillId: string, options: WorkflowCommandOptions & { confirmed?: boolean } = {}): Promise<void> {
  if (!options.confirmed) throw new Error('skill deletion requires the explicit --yes confirmation flag');
  const graphs = new GraphStore();
  const references = graphs.listRevisions()
    .filter((revision) => revision.document.nodes.some((node) => node.skills.some((binding) => binding.skillId === skillId)))
    .map((revision) => revision.id);
  const store = new SkillStore();
  store.deleteSkill(skillId, references);
  const result = { skillId, deleted: true, removedObjectFiles: store.sweepObjects() };
  process.stdout.write(options.json ? `${JSON.stringify(result, null, 2)}\\n` : `Deleted ${skillId}; removed ${result.removedObjectFiles} unreferenced content object(s).\\n`);
}

export async function workflowExportSkill(skillId: string, revisionId: string, file: string, options: WorkflowCommandOptions = {}): Promise<void> {
  const bundle = new SkillStore().exportPortable(skillId, revisionId);
  writeFileSync(file, `${bundle}\\n`, { encoding: 'utf8', flag: 'wx' });
  if (options.json) process.stdout.write(`${JSON.stringify({ skillId, revisionId, file, format: 'eamilos.skill', formatVersion: 1 })}\\n`);
  else process.stdout.write(`Exported ${skillId} @ ${revisionId} to ${file}\\n`);
}

export async function workflowImportSkillBundle(file: string, options: WorkflowCommandOptions = {}): Promise<void> {
  const result = new SkillStore().importPortable(readFileSync(file, 'utf8'));
  if (options.json) process.stdout.write(`${JSON.stringify({ skillId: result.skill.id, revisionId: result.revision.id, files: result.revision.files.length })}\\n`);
  else process.stdout.write(`Imported ${result.skill.id} @ ${result.revision.id} (${result.revision.files.length} files)\\n`);
}

export async function workflowImportSkill(locator: string, options: WorkflowCommandOptions = {}): Promise<void> {
  const store = new SkillStore();
  const imported = importFolder({ locator, importedAt: new Date().toISOString() });
  const contents: Record<string, Buffer> = {};
  for (const file of imported.files) contents[file.path] = readFileSync(join(locator, file.path));
  const skillId = `skill_${randomUUID()}`;
  const record = store.publish(skillId, imported, contents);
  if (options.json) {
    process.stdout.write(
      `${JSON.stringify({ skillId: record.skill.id, revisionId: record.revision.id, files: imported.files.length }, null, 2)}\n`,
    );
  } else {
    process.stdout.write(`Imported ${record.skill.id} @ ${record.revision.id}\n`);
  }
}

export { resolveSkills, renderSkillSection, describeDelivery };
