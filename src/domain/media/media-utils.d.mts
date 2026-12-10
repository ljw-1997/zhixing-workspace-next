export interface MediaInventoryRecord {
  reference: string;
  name?: string;
  type?: string;
  size?: number;
  createdAt?: number;
  lastReferencedAt?: number;
}

export interface MediaInventoryEntry extends Required<MediaInventoryRecord> {
  referenceCount: number;
  referenced: boolean;
  reviewAsUnused: boolean;
}

export interface MediaInventorySummary {
  scanComplete: boolean;
  totalItems: number;
  totalBytes: number;
  referencedItems: number;
  unreferencedItems: number;
  cloudReferenceCount: number;
  missingLocalReferences: string[];
  entries: MediaInventoryEntry[];
}

export function summarizeMediaInventory(input?: {
  records?: MediaInventoryRecord[];
  localReferences?: string[];
  cloudReferences?: string[];
  scanComplete?: boolean;
}): MediaInventorySummary;
