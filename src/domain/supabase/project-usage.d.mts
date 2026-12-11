export interface ProjectUsageMetrics {
  database_bytes: number;
  workspace_table_bytes: number;
  storage_bytes: number;
  storage_file_count: number;
  measured_at: string;
}

export function normalizeProjectUsage(value: unknown): ProjectUsageMetrics;
