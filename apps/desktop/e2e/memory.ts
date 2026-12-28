import { changeMemory, type MemoryOperation, type MemoryScope } from '@abrys/core';
import { ctx } from '../src/app';

/** Run in the browser so test data uses the same session as the controls. */
export function seedMemory(scope: MemoryScope, operations: MemoryOperation[]) {
  return changeMemory(ctx, scope, operations);
}
