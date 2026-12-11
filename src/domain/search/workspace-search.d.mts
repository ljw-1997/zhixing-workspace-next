import type { WorkspaceV5 } from '../workspace/types';

export const MAX_WORKSPACE_SEARCH_RESULTS: number;

export type WorkspaceSearchResultType = 'note' | 'resource' | 'record';

export interface WorkspaceSearchResult {
  type: WorkspaceSearchResultType;
  id: string;
  title: string;
  label: string;
  excerpt: string;
  target: {
    name: 'knowledge' | 'resources' | 'records';
    query: Record<string, string>;
  };
}

export function searchWorkspace(
  workspace: WorkspaceV5 | null | undefined,
  rawQuery: unknown,
  limit?: number,
): WorkspaceSearchResult[];
