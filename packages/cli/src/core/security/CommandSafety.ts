/**
 * EAM-P07 CP-20 §4.6 — untrusted data must never become a shell command.
 *
 * ## The two real hazards this addresses
 *
 * **1. Windows argument re-interpretation.** `TerminalSessionManager.createSession` spawns with
 * `shell: process.platform === 'win32'`, which is the correct choice there (many agent CLIs are `.cmd`
 * shims and cannot be spawned directly). The consequence is that on Windows every element of `args`
 * passes through `cmd.exe` parsing. A task description that reaches `runArgs(prompt)` — which is the
 * normal path for argv-delivered prompts — can therefore contain `&`, `|`, `%VAR%`, `^` or quotes and
 * change *which command runs*, not merely what it is told. On POSIX the same spawn is safe because no
 * shell is involved. The difference is a platform-specific hole, and treating it as "fine because
 * POSIX is fine" is how it survives.
 *
 * **2. Command composition from task metadata.** Anything that builds a command *string* from mission
 * or task data has already lost the distinction between data and code. This module refuses to expose
 * such a helper: `describeCommand` produces an INSPECTION string and is explicitly documented as not
 * executable, so a future caller cannot pick it up and hand it to a shell by accident.
 *
 * ## What this module deliberately does not do
 *
 * It does not sanitise prompts. Rewriting an operator's prompt is a correctness and integrity problem
 * of its own — an escape that silently changes the user's words is worse than refusing. The
 * defence is at the boundary: on Windows, untrusted values are quoted for `cmd.exe`; on POSIX, no
 * quoting is applied because no shell will read the argument.
 */

/** Characters `cmd.exe` treats as syntax even inside an otherwise ordinary argument. */
const CMD_UNSAFE = /(["\^&|<>()%!])/g;
/**
 * The characters that actually make a cmd.exe argument dangerous.
 *
 * Deliberately NOT the same set as CMD_UNSAFE: cmd.exe also treats `;`, the backtick and a newline as
 * command separators, and none of them are in the escaping class. A payload of `objective; rm -rf /`
 * was reported SAFE here until this was fixed — testing only the characters the quoter happens to know
 * about is how a safety check ends up certifying the input it cannot handle.
 */
const CMD_UNSAFE_PROBE = /["\\^&|<>()%!;`\r\n]/;

/**
 * Characters a POSIX shell treats as syntax.
 *
 * `;` alone was missed by the first version of this module — the payload list contains
 * `objective; rm -rf /` and it was reported safe, because only cmd.exe metacharacters were checked.
 * A shell-safety check that does not know the shell's own metacharacters is not a check.
 */
const SH_UNSAFE = /([;&|$`\\<>(){}[\]*?~#!])/g;
/** Same character class, non-global: `test()` on a /g regex is stateful and silently alternates. */
const SH_UNSAFE_PROBE = /[;&|$`\\<>(){}[\]*?~#!]/;

/**
 * Quote one argument for `cmd.exe`.
 *
 * Windows command-line quoting is not a total function: `%VAR%` expansion happens before any quoting
 * can protect it, and `!` is live under delayed expansion. So this escapes what it can and reports what
 * it cannot, rather than returning a string that looks safe and is not.
 */
export function quoteForCmdExe(argument: string): { readonly quoted: string; readonly residualRisk: string | null } {
  const escaped = argument.replace(CMD_UNSAFE, '^$1');
  const residual = /%[A-Za-z_][A-Za-z0-9_]*%/.test(argument)
    ? 'the argument contains a %NAME% sequence, whose expansion cannot be suppressed by quoting'
    : null;
  return { quoted: `"${escaped}"`, residualRisk: residual };
}

export interface ArgumentSafety {
  /** True when every argument can be passed without a shell re-interpreting it. */
  readonly safe: boolean;
  /** Arguments that need quoting on the platform in question, with the reason. */
  readonly hazards: readonly { readonly index: number; readonly reason: string; readonly value: string }[];
  /** What the caller should do about it. */
  readonly advice: string;
}

/**
 * Inspect an argv array against the platform's actual launch semantics.
 *
 * `shellInvolved` is passed in rather than inferred, because it is the *spawn call* that decides it —
 * inferring from `process.platform` here would silently disagree with a caller that changed its spawn
 * options, and that disagreement is precisely the bug class.
 */
export function inspectArguments(
  args: readonly string[],
  options: { readonly shellInvolved: boolean; readonly platform?: NodeJS.Platform },
): ArgumentSafety {
  if (!options.shellInvolved) {
    // No shell: arguments are passed as a vector and cannot become syntax. This is the POSIX case and
    // it is safe even for a prompt full of `; rm -rf /`.
    return { safe: true, hazards: [], advice: 'no shell is involved; arguments cannot be re-interpreted' };
  }

  const platform = options.platform ?? process.platform;
  const hazards: { index: number; reason: string; value: string }[] = [];

  for (const [index, value] of args.entries()) {
    if (platform === 'win32') {
      const { residualRisk } = quoteForCmdExe(value);
      if (CMD_UNSAFE_PROBE.test(value) || residualRisk !== null) {
        hazards.push({
          index,
          value,
          reason: residualRisk ?? 'contains cmd.exe metacharacters that quoting rewrites',
        });
      }
    } else {
      // A shell was explicitly requested on POSIX. Arguments containing shell syntax become syntax;
      // an argument with none is still a bare word, so it is not reported as a hazard — that keeps the
      // signal meaningful instead of crying wolf on every argument.
      if (SH_UNSAFE_PROBE.test(value) || /\s/.test(value)) {
        hazards.push({
          index,
          value,
          reason: 'a shell was requested on POSIX and the argument contains command syntax',
        });
      }
    }
  }

  return {
    safe: hazards.length === 0,
    hazards,
    advice:
      hazards.length === 0
        ? 'arguments are shell-safe on this platform'
        : 'pass args without a shell, or quote them for cmd.exe and accept the residual %NAME% risk',
  };
}

/**
 * A human-readable rendering of a command, for logs and error messages.
 *
 * Named `describe` rather than `build` or `format` on purpose: this string is NOT executable and must
 * never be handed to a shell. The name is the guard.
 */
export function describeCommandForInspection(executable: string, args: readonly string[]): string {
  return [executable, ...args.map((arg) => (/\s/.test(arg) ? JSON.stringify(arg) : arg))].join(' ');
}
