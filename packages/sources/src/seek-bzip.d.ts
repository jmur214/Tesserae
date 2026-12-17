/** seek-bzip 2.0 (MIT): a pure JavaScript bzip2 decoder. Only the call used is typed. */
declare module 'seek-bzip' {
  const Bunzip: {
    /** Decode a whole buffer; with multistream, every stream in it, not just the first. */
    decode(input: Uint8Array, output?: undefined, multistream?: boolean): Buffer;
  };
  export default Bunzip;
}
