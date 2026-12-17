import type { ApiMapLayer } from '@tesserae/core';

/** A layer as a builder returns it: what it does not draw may be left out. */
export type BuiltLayer = Omit<ApiMapLayer, 'areas' | 'cells' | 'coverage' | 'coverageLabel' | 'image'> & Partial<Pick<ApiMapLayer, 'areas' | 'cells' | 'coverage' | 'coverageLabel' | 'image'>>;
