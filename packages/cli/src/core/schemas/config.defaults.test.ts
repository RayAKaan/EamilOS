import { describe, expect, it } from 'vitest';
import { z } from 'zod';

/**
 * EAM-P03 SEC-P02-001 — zod 4 default semantics.
 *
 * Upgrading zod 3 -> 4 in the shipping package exposed two breaking changes that the
 * typechecker caught only once the real dependency was installed:
 *
 *  1. `z.record(valueSchema)` now requires an explicit key schema.
 *  2. `z.object({...}).default({})` no longer compiles: the default must be the schema's
 *     INPUT type, and `{}` is not that type. zod 4 provides `prefault()` for the zod 3
 *     behaviour — materialise defaults, then validate.
 *
 * This test pins the *behaviour* rather than the syntax, so a future migration cannot
 * silently change it. It deliberately builds its own schemas: the point is the semantic,
 * and the real ConfigSchema's required sections are covered by its own consumers.
 */

const nested = z
  .object({
    enabled: z.boolean().default(true),
    threshold: z.number().int().default(3),
  })
  .prefault({});

describe('EAM-P03 SEC-P02-001: zod 4 default semantics', () => {
  it('prefault() on an object materialises nested defaults for an omitted key', () => {
    const schema = z.object({ section: nested });
    const parsed = schema.parse({});
    expect(parsed.section).toEqual({ enabled: true, threshold: 3 });
  });

  it('prefault() still validates a supplied value instead of replacing it', () => {
    const schema = z.object({ section: nested });
    const parsed = schema.parse({ section: { enabled: false, threshold: 9 } });
    expect(parsed.section).toEqual({ enabled: false, threshold: 9 });
  });

  it('prefault() does not bypass validation of an invalid supplied value', () => {
    const schema = z.object({ section: nested });
    expect(() => schema.parse({ section: { enabled: 'yes' } })).toThrow();
  });

  it('z.record now requires a key schema', () => {
    // Both forms are accepted in zod 4 only when the key type is explicit.
    const withKey = z.record(z.string(), z.enum(['cheap', 'strong']));
    expect(withKey.parse({ refactor: 'strong' })).toEqual({ refactor: 'strong' });
    expect(() => withKey.parse({ refactor: 'enormous' })).toThrow();
  });

  it('an empty record default is produced for an omitted key', () => {
    const schema = z.object({ routing: z.record(z.string(), z.string()).default({}) });
    expect(schema.parse({})).toEqual({ routing: {} });
  });
});
