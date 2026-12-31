import chatKnowledgeOrigin from '../../../../packages/core/migrations/0018_chat_knowledge_origin.sql?raw';
import knowledgeV1 from '../../../../packages/core/migrations/0017_knowledge_v1.sql?raw';
import removeKnowledgeMap from '../../../../packages/core/migrations/0016_remove_knowledge_map.sql?raw';
import projectContextEnabled from '../../../../packages/core/migrations/0015_project_context_enabled.sql?raw';
import memoryJson from '../../../../packages/core/migrations/0014_memory_json.sql?raw';
import removeMemory from '../../../../packages/core/migrations/0013_remove_memory.sql?raw';
import materialTitleSource from '../../../../packages/core/migrations/0012_material_title_source.sql?raw';
import bookChatTitles from '../../../../packages/core/migrations/0011_book_chat_titles.sql?raw';
import materialNames from '../../../../packages/core/migrations/0010_material_names.sql?raw';
import reader from '../../../../packages/core/migrations/0009_reader.sql?raw';
import keys from '../../../../packages/core/migrations/0006_context_keys.sql?raw';
import documents from '../../../../packages/core/migrations/0007_conversation_documents.sql?raw';
import readAt from '../../../../packages/core/migrations/0008_chat_read_at.sql?raw';
import controls from '../../../../packages/core/migrations/0005_message_controls.sql?raw';
import history from '../../../../packages/core/migrations/0004_message_history.sql?raw';
import fts from '../../../../packages/core/migrations/0002_fts.sql?raw';
import init from '../../../../packages/core/migrations/0001_init.sql?raw';
import overrides from '../../../../packages/core/migrations/0003_model_overrides.sql?raw';
import type { MigrationStep } from '@abrys/core';

export const browserMigrations: MigrationStep[] = [
  { version: 1, sql: init },
  { version: 2, sql: fts },
  { version: 3, sql: overrides },
  { version: 4, sql: history },
  { version: 5, sql: controls },
  { version: 6, sql: keys },
  { version: 7, sql: documents },
  { version: 8, sql: readAt },
  { version: 9, sql: reader },
  { version: 10, sql: materialNames },
  { version: 11, sql: bookChatTitles },
  { version: 12, sql: materialTitleSource },
  { version: 13, sql: removeMemory },
  { version: 14, sql: memoryJson },
  { version: 15, sql: projectContextEnabled },
  { version: 16, sql: removeKnowledgeMap },
  { version: 17, sql: knowledgeV1 },
  { version: 18, sql: chatKnowledgeOrigin },
];
