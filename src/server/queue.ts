type EmitFn = (message: string) => void
type TaskFn = (emit: EmitFn) => Promise<void>

interface QueueEntry {
  id: string
  fn: TaskFn
}

export class TaskQueue {
  private readonly queue: QueueEntry[] = []
  private processing = false
  private currentId: string | null = null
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
      try {
        await entry.fn((message) => this.emit(message))
      } catch (error) {
        this.emit(`Error in task ${entry.id}: ${String(error)}`)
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
