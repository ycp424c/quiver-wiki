type EmitFn = (message: string) => void
type TaskFn = (emit: EmitFn, control: TaskControl) => Promise<void>

export class TaskCancelledError extends Error {
  constructor(message = 'Task cancelled') {
    super(message)
    this.name = 'TaskCancelledError'
  }
}

export interface TaskControl {
  signal: AbortSignal
  isCancelled: () => boolean
  throwIfCancelled: () => void
}

interface QueueEntry {
  id: string
  fn: TaskFn
}

interface CancelTaskResult {
  cancelledRunning: boolean
  removedPending: number
}

export class TaskQueue {
  private readonly queue: QueueEntry[] = []
  private processing = false
  private currentId: string | null = null
  private currentController: AbortController | null = null
  private listeners: Array<(message: string) => void> = []
  private doneResolvers: Array<() => void> = []

  onEvent(listener: (message: string) => void): void {
    this.listeners.push(listener)
  }

  removeListener(listener: (message: string) => void): void {
    this.listeners = this.listeners.filter((current) => current !== listener)
  }

  enqueue(id: string, fn: TaskFn): void {
    this.queue.push({ id, fn })
    if (!this.processing) {
      this.process().catch((error) => {
        this.emit(`Queue processing failed: ${String(error)}`)
      })
    }
  }

  getStatus(): { running: string | null; pending: number } {
    return {
      running: this.currentId,
      pending: this.queue.length,
    }
  }

  getTaskStatus(id: string): { running: boolean; pending: number } {
    return {
      running: this.currentId === id,
      pending: this.queue.filter((entry) => entry.id === id).length,
    }
  }

  cancel(id: string): CancelTaskResult {
    let removedPending = 0
    this.queue.splice(
      0,
      this.queue.length,
      ...this.queue.filter((entry) => {
        if (entry.id !== id) {
          return true
        }
        removedPending += 1
        return false
      }),
    )

    let cancelledRunning = false
    if (this.currentId === id && this.currentController && !this.currentController.signal.aborted) {
      this.currentController.abort(new TaskCancelledError(`Task ${id} cancelled by user`))
      cancelledRunning = true
    }

    if (cancelledRunning || removedPending > 0) {
      this.emit(`Task ${id} cancel requested (running=${cancelledRunning}, removedPending=${removedPending})`)
    }

    return { cancelledRunning, removedPending }
  }

  async waitForAll(): Promise<void> {
    if (!this.processing && this.queue.length === 0) {
      return
    }

    await new Promise<void>((resolve) => {
      this.doneResolvers.push(resolve)
    })
  }

  private emit(message: string): void {
    for (const listener of this.listeners) {
      listener(message)
    }
  }

  private async process(): Promise<void> {
    this.processing = true

    while (this.queue.length > 0) {
      const entry = this.queue.shift()
      if (!entry) {
        continue
      }

      this.currentId = entry.id
      const controller = new AbortController()
      this.currentController = controller
      const control: TaskControl = {
        signal: controller.signal,
        isCancelled: () => controller.signal.aborted,
        throwIfCancelled: () => {
          if (controller.signal.aborted) {
            throw new TaskCancelledError(`Task ${entry.id} cancelled`)
          }
        },
      }
      try {
        await entry.fn((message) => this.emit(message), control)
        if (controller.signal.aborted) {
          this.emit(`Task ${entry.id} cancelled`)
        }
      } catch (error) {
        if (controller.signal.aborted || error instanceof TaskCancelledError) {
          this.emit(`Task ${entry.id} cancelled`)
        } else {
          this.emit(`Error in task ${entry.id}: ${String(error)}`)
        }
      } finally {
        this.currentController = null
      }
    }

    this.currentId = null
    this.processing = false
    for (const resolve of this.doneResolvers) {
      resolve()
    }
    this.doneResolvers = []
  }
}
