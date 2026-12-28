/** WebGPU 的最小类型声明，仅覆盖本项目用到的部分 */
export interface GpuBufferLike { destroy: () => void }
export interface GpuPipelineLike { getBindGroupLayout: (index: number) => unknown }
export interface GpuPassLike {
  setPipeline: (p: GpuPipelineLike) => void;
  setBindGroup: (index: number, group: unknown) => void;
  dispatchWorkgroups: (count: number) => void;
  end: () => void;
}
export interface GpuDeviceLike {
  createBuffer: (d: { size: number; usage: number }) => GpuBufferLike;
  createShaderModule: (d: { code: string }) => unknown;
  createComputePipelineAsync: (d: { layout: 'auto'; compute: { module: unknown } }) => Promise<GpuPipelineLike>;
  createBindGroup: (d: { layout: unknown; entries: { binding: number; resource: { buffer: GpuBufferLike } }[] }) => unknown;
  createCommandEncoder: () => { beginComputePass: () => GpuPassLike; finish: () => unknown };
  queue: { submit: (buffers: unknown[]) => void; onSubmittedWorkDone: () => Promise<void> };
  destroy: () => void;
}
export interface GpuAdapterLike {
  features: { has: (name: string) => boolean };
  limits: { maxStorageBufferBindingSize: number; maxBufferSize: number };
  info?: { vendor?: string; architecture?: string; description?: string };
  requestDevice: () => Promise<GpuDeviceLike>;
}
export interface GpuLike {
  requestAdapter: (options: { powerPreference: string }) => Promise<GpuAdapterLike | null>;
}
export const getGpu = (): GpuLike | undefined => (navigator as { gpu?: GpuLike }).gpu;
