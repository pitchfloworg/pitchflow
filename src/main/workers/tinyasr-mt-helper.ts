import { performance } from 'node:perf_hooks'
import { isMainThread, parentPort, workerData } from 'node:worker_threads'

export const MT_CTL_STEP = 0
export const MT_CTL_TASK_COUNT = 1
export const MT_CTL_NEXT_TASK = 2
export const MT_CTL_DONE_WORKERS = 3
export const MT_CTL_TASK_FN = 4
export const MT_CTL_CTX_PTR = 5
export const MT_CTL_READY_WORKERS = 6
export const MT_CTL_ERROR_FLAG = 7

export interface WasmMemoryDescriptor {
  initial: number
  maximum?: number
  shared?: boolean
}

export interface WasmMemory {
  readonly buffer: ArrayBufferLike
  grow: (delta: number) => number
}

export interface WasmGlobal {
  value: unknown
}

export type WasmExports = Record<string, unknown>
export type WasmImports = Record<string, Record<string, unknown>>

export interface WasmModule {
  readonly __brand?: 'WasmModule'
}

export interface WasmInstance {
  readonly exports: WasmExports
}

export interface WasmApi {
  Memory: new (descriptor: WasmMemoryDescriptor) => WasmMemory
  Global: new (descriptor: { value: string; mutable?: boolean }, v?: unknown) => WasmGlobal
  Module: new (bytes: Uint8Array | ArrayBuffer) => WasmModule
  Instance: new (module: WasmModule, importObject?: WasmImports) => WasmInstance
}

export function getWebAssembly(): WasmApi {
  const api = (globalThis as { WebAssembly?: WasmApi }).WebAssembly
  if (!api) {
    throw new Error('WebAssembly runtime is unavailable in this environment')
  }
  return api
}

export interface TinyAsrMtWorkerData {
  wasmBytes: Uint8Array
  memory: WasmMemory
  ctl: Int32Array
  stackTop: number
  tlsBase: number
}

interface MtHelperExports {
  __stack_pointer: WasmGlobal
  __wasm_init_tls: (base: number) => void
  tinyasr_web_task: (taskFn: number, ctxPtr: number, index: number) => void
}

function isMtWorkerData(value: unknown): value is TinyAsrMtWorkerData {
  if (typeof value !== 'object' || value === null) return false
  const wasm = getWebAssembly()
  const candidate = value as Partial<TinyAsrMtWorkerData>
  return (
    candidate.wasmBytes instanceof Uint8Array &&
    candidate.memory instanceof wasm.Memory &&
    candidate.ctl instanceof Int32Array &&
    typeof candidate.stackTop === 'number' &&
    typeof candidate.tlsBase === 'number'
  )
}

function extractMtExports(exports: WasmExports): MtHelperExports {
  const wasm = getWebAssembly()
  const stackPointer = exports.__stack_pointer
  const initTls = exports.__wasm_init_tls
  const webTask = exports.tinyasr_web_task

  if (!(stackPointer instanceof wasm.Global)) {
    throw new Error('TinyASR MT WASM missing __stack_pointer global export')
  }
  if (typeof initTls !== 'function') {
    throw new Error('TinyASR MT WASM missing __wasm_init_tls export')
  }
  if (typeof webTask !== 'function') {
    throw new Error('TinyASR MT WASM missing tinyasr_web_task export')
  }

  return {
    __stack_pointer: stackPointer,
    __wasm_init_tls: initTls as (base: number) => void,
    tinyasr_web_task: webTask as (taskFn: number, ctxPtr: number, index: number) => void
  }
}

export function runMtHelperLoop(data: TinyAsrMtWorkerData): void {
  const { wasmBytes, memory, ctl, stackTop, tlsBase } = data

  try {
    const wasm = getWebAssembly()
    const moduleBytes = new Uint8Array(wasmBytes.byteLength)
    moduleBytes.set(wasmBytes)
    const wasmModule = new wasm.Module(moduleBytes)
    const instance = new wasm.Instance(wasmModule, {
      env: {
        memory,
        now: (): number => performance.now() / 1000,
        parallel_for: (): void => {
          // Helper threads execute individual tasks and never dispatch nested parallel_for calls.
        }
      }
    })

    const exports = extractMtExports(instance.exports)
    exports.__stack_pointer.value = stackTop
    exports.__wasm_init_tls(tlsBase)

    Atomics.add(ctl, MT_CTL_READY_WORKERS, 1)
    Atomics.notify(ctl, MT_CTL_READY_WORKERS)
    parentPort?.postMessage({ type: 'ready' })

    let lastStep = 0
    for (;;) {
      Atomics.wait(ctl, MT_CTL_STEP, lastStep)
      const currentStep = Atomics.load(ctl, MT_CTL_STEP)
      if (currentStep === -1) {
        break
      }
      if (currentStep === lastStep) {
        continue
      }
      lastStep = currentStep

      const taskCount = Atomics.load(ctl, MT_CTL_TASK_COUNT)
      const taskFn = Atomics.load(ctl, MT_CTL_TASK_FN)
      const ctxPtr = Atomics.load(ctl, MT_CTL_CTX_PTR)

      for (;;) {
        const idx = Atomics.add(ctl, MT_CTL_NEXT_TASK, 1)
        if (idx >= taskCount) {
          break
        }
        exports.tinyasr_web_task(taskFn, ctxPtr, idx)
      }

      Atomics.add(ctl, MT_CTL_DONE_WORKERS, 1)
      Atomics.notify(ctl, MT_CTL_DONE_WORKERS)
    }
  } catch (err) {
    Atomics.store(ctl, MT_CTL_ERROR_FLAG, 1)
    Atomics.notify(ctl, MT_CTL_READY_WORKERS)
    const message = err instanceof Error ? err.message : String(err)
    parentPort?.postMessage({ type: 'error', message })
  }
}

if (!isMainThread) {
  if (isMtWorkerData(workerData)) {
    runMtHelperLoop(workerData)
  } else if (parentPort) {
    parentPort.once('message', (message: unknown) => {
      if (isMtWorkerData(message)) {
        runMtHelperLoop(message)
      }
    })
  }
}
