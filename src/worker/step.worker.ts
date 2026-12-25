// Reads STEP and IGES files with the OpenCASCADE kernel compiled to WebAssembly.
import occt from 'occt-import-js';
import wasm from 'occt-import-js/dist/occt-import-js.wasm?url';
interface Mesh { color?: number[]; attributes: { position: { array: number[] } }; index: { array: number[] } }
self.onmessage = async (e: MessageEvent<{ kind: 'step' | 'iges'; buf: ArrayBuffer }>) => {
  const post = (self as unknown as Worker).postMessage.bind(self);
  try {
    const k = await occt({ locateFile: () => wasm }), opt = { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.002, angularDeflection: 0.6 }, u = new Uint8Array(e.data.buf);
    const r = e.data.kind === 'step' ? k.ReadStepFile(u, opt) : k.ReadIgesFile(u, opt); if (!r.success) return post({ meshes: [], error: 'This file could not be read as STEP or IGES. Export it again, or try GLB.' });
    post({ meshes: r.meshes.map((m: Mesh) => ({ pos: new Float32Array(m.attributes.position.array), idx: new Uint32Array(m.index.array), color: m.color })) });
  } catch (x) { post({ meshes: [], error: `The CAD reader ran out of memory or failed (${(x as Error).message ?? x}). Export a smaller assembly.` }); }
};
