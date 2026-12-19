import { z } from 'zod';

/**
 * Shape of the `latest.json` manifest published with every release (ADR-026 D1, D5, D8).
 * Each platform entry carries two signatures over the same archive: the minisign (Ed25519)
 * one the updater plugin verifies, and the ML-DSA-65 lattice one the Rust gate verifies
 * before install. `kill_switch` is reserved: it stays absent until we need it, but every
 * client understands it from day one. `message` is an i18n key, never raw text.
 */
export const updateManifestSchema = z.object({
  version: z.string().min(1),
  pub_date: z.string().min(1),
  build_date: z.string().optional(),
  commit: z.string().optional(),
  notes: z.string().optional(),
  kill_switch: z
    .object({
      min_version: z.string().min(1),
      mandatory: z.boolean(),
      message: z.string().min(1),
    })
    .optional(),
  platforms: z.record(
    z.string(),
    z.object({
      signature: z.string().min(1),
      url: z.string().min(1),
      mldsa_signature: z.string().min(1).optional(),
    }),
  ),
});

export type UpdateManifest = z.infer<typeof updateManifestSchema>;
export type UpdateKillSwitch = NonNullable<UpdateManifest['kill_switch']>;
