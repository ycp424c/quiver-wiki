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
})
