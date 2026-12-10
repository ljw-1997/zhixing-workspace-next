import type { ResourceItem, WorkspaceV5 } from '../workspace/types';

export const DEFAULT_RESOURCE_CATEGORIES: readonly string[];
export const MAX_RESOURCE_TITLE_LENGTH: number;
export const MAX_RESOURCE_CATEGORY_LENGTH: number;
export const MAX_RESOURCE_TAG_LENGTH: number;
export const MAX_RESOURCE_DESCRIPTION_LENGTH: number;

export interface ResourceInput {
  title: string;
  url: string;
  category?: string;
  tag?: string;
  desc?: string;
}

export interface ResourceFilters {
  category?: string;
  tag?: string;
  query?: string;
}

export interface ResourceViewModel {
  rows: ResourceItem[];
  categories: string[];
  tags: string[];
  selectedCategory: string;
  selectedTag: string;
  total: number;
  filteredCount: number;
  categoryCount: number;
  tagCount: number;
}

export function normalizeResourceUrl(value: string): string;
export function normalizeResourceInput(input: ResourceInput): Required<ResourceInput>;
export function findDuplicateResource(resources: ResourceItem[], url: string, excludedId?: string | null): ResourceItem | null;
export function buildResourceViewModel(workspace: Pick<WorkspaceV5, 'resources'>, filters?: ResourceFilters): ResourceViewModel;
