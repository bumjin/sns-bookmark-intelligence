export type ItemStatus = 'SAVED' | 'EXTRACTING' | 'COMPLETED' | 'FAILED';

export interface ItemDto {
  id: string;
  sourceType: string;
  sourceId: string | null;
  originalUrl: string;
  canonicalUrl: string;
  title: string | null;
  authorName: string | null;
  authorUrl: string | null;
  thumbnailUrl: string | null;
  status: ItemStatus;
  errorMessage: string | null;
  memo: string | null;
  isRead: boolean;
  isArchived: boolean;
  rating: number | null;
  savedAt: string;
  tags: Array<{ id: string; name: string }>;
  collectionIds: string[];
}
