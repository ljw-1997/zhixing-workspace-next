export const MAX_KNOWLEDGE_TITLE_CHARS: number;
export const MAX_KNOWLEDGE_CATEGORY_CHARS: number;
export const MAX_KNOWLEDGE_CONTENT_CHARS: number;
export const MAX_KNOWLEDGE_MEDIA_BYTES: number;
export function normalizeKnowledgeNoteInput(input: unknown): { title: string; category: string; content: string };
export function extractKnowledgePlainText(content: string): string;
export function createKnowledgeExcerpt(content: string, maxLength?: number): string;
export function collectKnowledgeMediaReferences(content: string): string[];
export function isKnowledgeMediaReference(reference: string): boolean;
