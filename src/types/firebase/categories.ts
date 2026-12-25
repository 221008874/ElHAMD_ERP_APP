import type { Timestamps } from './common';

export interface Category extends Timestamps {
  id: string;
  name: string;
  description?: string;
  parentId?: string;
  isActive: boolean;
}

export interface CategoryCreate {
  name: string;
  description?: string;
  parentId?: string;
}

export interface CategoryUpdate {
  code?: never;
  name?: string;
  description?: string;
  parentId?: string;
  isActive?: boolean;
}
