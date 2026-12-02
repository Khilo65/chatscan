/// <reference types="expo/types" />

// Metro asset modules (bundled images) — require()/import of these returns a
// numeric asset module id that expo-asset can resolve.
declare module '*.png' {
  const asset: number;
  export default asset;
}
