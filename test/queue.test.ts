import { describe, expect, it } from 'vitest'
import { TaskQueue } from '../src/server/queue'

describe('TaskQueue', () => {
  it('runs tasks sequentially', async () => {
    const order: number[] = []
    const queue = new TaskQueue()

    queue.enqueue('task-1', async (emit) => {
      await new Promise((resolve) => setTimeout(resolve, 50))
      order.push(1)
      emit('done-1')
    })
    queue.enqueue('task-2', async (emit) => {
      order.push(2)
      emit('done-2')
    })

    await queue.waitForAll()
    expect(order).toEqual([1, 2])
  })

  it('tracks status', async () => {
    const queue = new TaskQueue()
    queue.enqueue('t1', async () => {
      await new Promise((resolve) => setTimeout(resolve, 30))
    })

    expect(queue.getStatus().running).toBe('t1')
    expect(queue.getStatus().pending).toBe(0)

    await queue.waitForAll()
    expect(queue.getStatus().running).toBeNull()
  })

  it('collects events', async () => {
    const events: string[] = []
    const queue = new TaskQueue()
    queue.onEvent((msg) => events.push(msg))

    queue.enqueue('t1', async (emit) => {
      emit('step 1')
      emit('step 2')
    })

    await queue.waitForAll()
    expect(events).toEqual(['step 1', 'step 2'])
  })

  it('cancels a running task', async () => {
    const events: string[] = []
    const queue = new TaskQueue()
    queue.onEvent((message) => events.push(message))

    queue.enqueue('long-task', async (_emit, control) => {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 100)
        control.signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer)
            reject(new Error('aborted'))
          },
          { once: true },
        )
      })
    })

    await new Promise((resolve) => setTimeout(resolve, 10))
    const result = queue.cancel('long-task')
    expect(result.cancelledRunning).toBe(true)
    expect(result.removedPending).toBe(0)

    await queue.waitForAll()
    expect(events.some((message) => message.includes('Task long-task cancelled'))).toBe(true)
  })

  it('removes pending tasks on cancel', async () => {
    const queue = new TaskQueue()
    let executed = 0

    queue.enqueue('hold', async () => {
      await new Promise((resolve) => setTimeout(resolve, 60))
    })
    queue.enqueue('lint', async () => {
      executed += 1
    })

    await new Promise((resolve) => setTimeout(resolve, 10))
    const result = queue.cancel('lint')
    expect(result.cancelledRunning).toBe(false)
    expect(result.removedPending).toBe(1)

    await queue.waitForAll()
    expect(executed).toBe(0)
  })
})
