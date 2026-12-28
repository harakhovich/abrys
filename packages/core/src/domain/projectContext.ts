export const PROJECT_CONTEXT_MAX_LENGTH = 8000;

export function validateProjectContext(instructions: string, enabled: boolean): void {
  if (typeof instructions !== 'string') throw new Error('project context must be a string');
  if (typeof enabled !== 'boolean') throw new Error('project context enabled must be a boolean');
  if (instructions.length > PROJECT_CONTEXT_MAX_LENGTH) throw new Error('project context is too long');
  if (enabled && !instructions.trim()) throw new Error('project context is required when enabled');
}
