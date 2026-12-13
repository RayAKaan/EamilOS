import type { HarnessDescriptor } from './types.js';

/**
 * THE capability-requirement translation table — one authority for both gates.
 *
 * A task states what it needs in the canonical §K.4 vocabulary (`nonInteractiveExecution`,
 * `nativeSessionResume`, ...). A harness advertises a COARSE capability view
 * (`HarnessDescriptor['capabilities']`: execution, fileEditing, ...). Two gates inspect a dispatch —
 * `CandidateSelector` for harness selection and `EligibilityAndRanking` for resource eligibility — and
 * each previously carried its OWN copy of this table.
 *
 * The copies drifted. The resource copy was never taught the fine-grained names, so a directly
 * created task ("requires nonInteractiveExecution") was accepted by selection and then rejected at
 * the resource stage: `no resource passed the resource policy ... [capability]: missing capabilities:
 * nonInteractiveExecution`. Because a rejection by EITHER gate is fatal, the whole direct-execution
 * path was unreachable — the installed binary could not run a single-task mission against a
 * perfectly healthy harness. A comment asserting "identical to the other one, so the two cannot
 * disagree" is not a constraint; a shared import is.
 *
 * Mapping, not renaming: the requirement vocabulary is the contract and the descriptor keys are the
 * scheduler's view. The translation between two legitimate vocabularies lives here, once.
 */
export const CAPABILITY_ALIASES: Record<string, keyof HarnessDescriptor['capabilities']> = {

  // §K.4 fine-grained names → coarse descriptor axes.
  nonInteractiveExecution: 'execution',
  interactiveExecution: 'execution',
  oneShotPrompt: 'execution',
  toolExecution: 'commandExecution',
  workspaceModification: 'fileEditing',
  structuredOutput: 'streaming',
  streamingOutput: 'streaming',
  sessionAttachment: 'checkpointResume',
  nativeSessionResume: 'checkpointResume',
  persistentConversation: 'checkpointResume',
  /** A resume/pause/cancel request is satisfiable by a backend that can checkpoint and cancel. */
  pause: 'cancellation',
  versionInspection: 'commandExecution',
  code: 'codeGeneration',
  codeGeneration: 'codeGeneration',
  file: 'fileEditing',
  fileEditing: 'fileEditing',
  shell: 'commandExecution',
  commandExecution: 'commandExecution',
  research: 'webResearch',
  webResearch: 'webResearch',
  communication: 'communication',
  execution: 'execution',
  streaming: 'streaming',
  cancellation: 'cancellation',
  checkpointResume: 'checkpointResume',
  workspaceIsolation: 'workspaceIsolation',
  multimodal: 'multimodal',
  longContext: 'longContext',
};
