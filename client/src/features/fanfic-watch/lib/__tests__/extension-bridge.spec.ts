import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  EXTENSION_HELLO_MESSAGE_TYPE,
  EXTENSION_ID_STORAGE_KEY,
  FANFIC_DRAIN_PENDING_PULLS,
  ensureExtensionHelloListener,
  getChromeExtensionId,
  setChromeExtensionId,
  wakeExtensionPendingPullDrain,
} from '../extension-bridge'

describe('extension-bridge', () => {
  const sendMessage = vi.fn()
  const originalChrome = (globalThis as { chrome?: unknown }).chrome

  beforeEach(() => {
    localStorage.clear()
    sendMessage.mockReset()
    ;(globalThis as { chrome?: unknown }).chrome = {
      runtime: { sendMessage, lastError: undefined },
    }
    vi.stubEnv('VITE_BOOKORBIT_EXTENSION_ID', '')
  })

  afterEach(() => {
    if (originalChrome === undefined) {
      delete (globalThis as { chrome?: unknown }).chrome
    } else {
      ;(globalThis as { chrome?: unknown }).chrome = originalChrome
    }
    vi.unstubAllEnvs()
  })

  it('reads extension id from localStorage when env is empty', () => {
    setChromeExtensionId('abc123')
    expect(getChromeExtensionId()).toBe('abc123')
    expect(localStorage.getItem(EXTENSION_ID_STORAGE_KEY)).toBe('abc123')
  })

  it('prefers VITE_BOOKORBIT_EXTENSION_ID over localStorage', () => {
    setChromeExtensionId('from-storage')
    vi.stubEnv('VITE_BOOKORBIT_EXTENSION_ID', 'from-env')
    expect(getChromeExtensionId()).toBe('from-env')
  })

  it('stores extension id from BOOKORBIT_EXTENSION_HELLO window messages', () => {
    ensureExtensionHelloListener()
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { type: EXTENSION_HELLO_MESSAGE_TYPE, extensionId: 'hello-id' },
        source: window,
      }),
    )
    expect(getChromeExtensionId()).toBe('hello-id')
  })

  it('wakes with FANFIC_DRAIN_PENDING_PULLS and optional bookId', () => {
    setChromeExtensionId('ext-id')
    wakeExtensionPendingPullDrain(42)
    expect(sendMessage).toHaveBeenCalledTimes(1)
    expect(sendMessage.mock.calls[0]?.[0]).toBe('ext-id')
    expect(sendMessage.mock.calls[0]?.[1]).toEqual({
      type: FANFIC_DRAIN_PENDING_PULLS,
      bookId: 42,
    })
  })

  it('omits bookId when not provided', () => {
    setChromeExtensionId('ext-id')
    wakeExtensionPendingPullDrain()
    expect(sendMessage.mock.calls[0]?.[1]).toEqual({ type: FANFIC_DRAIN_PENDING_PULLS })
  })

  it('no-ops when extension id is missing', () => {
    wakeExtensionPendingPullDrain(1)
    expect(sendMessage).not.toHaveBeenCalled()
  })

  it('swallows sendMessage failures so the server queue remains the fallback', () => {
    setChromeExtensionId('ext-id')
    sendMessage.mockImplementation(() => {
      throw new Error('no extension')
    })
    expect(() => wakeExtensionPendingPullDrain(7)).not.toThrow()
  })
})
