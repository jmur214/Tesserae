import { greyLut } from '../../imagery/raster';

/** The grey scale: this cold and colder is white, this warm and warmer black. Wide enough for the coldest storm tops and a hot desert. */
export const COLD_K = 190;
export const WARM_K = 310;
export const GREY = greyLut(COLD_K, WARM_K);
