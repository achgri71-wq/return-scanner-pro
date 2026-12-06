import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const cloud = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
}))

vi.mock('./cloudLink', () => ({
  getCloudLinkSlot: cloud.get,
  putCloudLinkSlot: cloud.put,
}))

import { syncFlow } from './flowLink'

function installStorage(): void {
  const values = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
    },
  })
  Object.defineProperty(globalThis, 'BroadcastChannel', {
    configurable: true,
    value: undefined,
  })
}

describe('syncFlow cloud retry', () => {
  beforeEach(() => {
    installStorage()
    cloud.get.mockReset().mockResolvedValue({
      slot: 'flow',
      at: '2026-12-01T00:00:00.000Z',
      data: { distributors: [] },
    })
    cloud.put.mockReset()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(undefined)
  })

  it('retries a failed status publish instead of checkpointing it as synced', async () => {
    const data = {
      parcels: [
        {
          code: 'SYNC-001',
          status: 'returned',
          returnedAt: '2026-12-01T00:00:00.000Z',
          addedAt: '2026-11-30T00:00:00.000Z',
          listId: 'list-1',
        },
      ],
      registry: [],
      blacklist: [],
      listNames: new Map([['list-1', 'Test']]),
    }

    await expect(syncFlow(() => data)).rejects.toThrow('offline')
    expect(cloud.put).toHaveBeenCalledTimes(1)

    await expect(syncFlow(() => data)).resolves.toEqual({ pushed: 1 })
    expect(cloud.put).toHaveBeenCalledTimes(2)
  })
})
