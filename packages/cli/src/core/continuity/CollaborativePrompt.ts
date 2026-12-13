/**
 * The prompt a collaborative worker receives — P07-AC-160 (MD-013 §12.2).
 *
 * ## Why a builder rather than string concatenation at the call site
 *
 * The collaborative path used to send the task's own description as the entire prompt. A worker in a
 * collaboration therefore knew what *it* had been asked to do and nothing else: not the mission it was
 * serving, not what earlier work on the same mission had established. That is the "no collaborative
 * memory reuse" failure P07-AC-160 names, and it survives any amount of work on the memory *store*
 * because the store was never on the path.
 *
 * The order matters and is deliberate:
 *
 *   1. the mission, so the worker knows what it is contributing to;
 *   2. prior engineering memory, with provenance attached, so it knows what is already established;
 *   3. the task last, as the instruction it must act on.
 *
 * Memory placed after the task reads as an afterthought and competes with the instruction for attention.
 */

export interface CollaborativePromptInput {
  readonly task: { readonly title: string; readonly description: string };
  readonly missionGoal: string;
  /** Rendered memory block, already carrying provenance. Empty when nothing applies. */
  readonly memory: string;
}

export function buildCollaborativePrompt(input: CollaborativePromptInput): string {
  const sections: string[] = [];
  if (input.missionGoal.length > 0) sections.push(`MISSION GOAL:\n${input.missionGoal}`);
  if (input.memory.length > 0) sections.push(input.memory);
  sections.push(`TASK:\n${input.task.description.length > 0 ? input.task.description : input.task.title}`);
  // Single trailing newline: prompts are compared byte-for-byte in tests and written to journals.
  return `${sections.join('\n\n')}\n`;
}
