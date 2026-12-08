import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  EXTENSION_HELLO_MESSAGE_TYPE,
  EXTENSION_ID_STORAGE_KEY,
  FANFIC_ASSIST_LIGHT_META,
  FANFIC_DRAIN_PENDING_PULLS,
  FANFIC_PULL_UPDATE,
  FANFIC_SCAN,
  ensureExtensionHelloListener,
  getChromeExtensionId,
  setChromeExtensionId,
  wakeExtensionAssistLightMeta,
  wakeExtensionPendingPullDrain,
  wakeExtensionPullUpdate,
  wakeExtensionScan,
} from '../extension-bridge'

describe('extension-bridge', () => {
  const sendMessage = vi.fn<(extensionId: string, message: unknown, responseCallback?: (response: unknown) => void) => void>()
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

  it('wakes with FANFIC_PULL_UPDATE bookId first (linkUrl/libraryId optional)', () => {
    setChromeExtensionId('ext-id')
    wakeExtensionPullUpdate({ bookId: 42 })
    expect(sendMessage).toHaveBeenCalledTimes(1)
    expect(sendMessage.mock.calls[0]?.[0]).toBe('ext-id')
    expect(sendMessage.mock.calls[0]?.[1]).toEqual({
      type: FANFIC_PULL_UPDATE,
      bookId: 42,
    })
  })

  it('includes optional linkUrl and libraryId on FANFIC_PULL_UPDATE when provided', () => {
    setChromeExtensionId('ext-id')
    wakeExtensionPullUpdate({
      bookId: 5,
      linkUrl: ' https://archiveofourown.org/works/1 ',
      libraryId: 9,
    })
    expect(sendMessage.mock.calls[0]?.[1]).toEqual({
      type: FANFIC_PULL_UPDATE,
      bookId: 5,
      linkUrl: 'https://archiveofourown.org/works/1',
      libraryId: 9,
    })
  })

  it('falls back to FANFIC_DRAIN_PENDING_PULLS when FANFIC_PULL_UPDATE send throws', () => {
    setChromeExtensionId('ext-id')
    sendMessage.mockImplementationOnce(() => {
      throw new Error('primary failed')
    })
    wakeExtensionPullUpdate({ bookId: 7 })
    expect(sendMessage).toHaveBeenCalledTimes(2)
    expect(sendMessage.mock.calls[1]?.[1]).toEqual({
      type: FANFIC_DRAIN_PENDING_PULLS,
      bookId: 7,
    })
  })

  it('wakeExtensionPendingPullDrain still sends drain with optional bookId', () => {
    setChromeExtensionId('ext-id')
    wakeExtensionPendingPullDrain(42)
    expect(sendMessage.mock.calls[0]?.[1]).toEqual({
      type: FANFIC_DRAIN_PENDING_PULLS,
      bookId: 42,
    })
  })

  it('no-ops when extension id is missing', () => {
    wakeExtensionPullUpdate({ bookId: 1 })
    expect(sendMessage).not.toHaveBeenCalled()
  })

  it('wakes FANFIC_ASSIST_LIGHT_META with AO3 items', () => {
    setChromeExtensionId('ext-id')
    const ok = wakeExtensionAssistLightMeta({
      libraryId: 3,
      items: [{ bookId: 9, sourceUrl: ' https://archiveofourown.org/works/1 ', site: 'ao3' }],
    })
    expect(ok).toBe(true)
    expect(sendMessage.mock.calls[0]?.[1]).toEqual({
      type: FANFIC_ASSIST_LIGHT_META,
      libraryId: 3,
      items: [{ bookId: 9, sourceUrl: 'https://archiveofourown.org/works/1', site: 'ao3' }],
    })
  })

  it('wakes FANFIC_SCAN with optional libraryId', () => {
    setChromeExtensionId('ext-id')
    const ok = wakeExtensionScan({ libraryId: 12 })
    expect(ok).toBe(true)
    expect(sendMessage.mock.calls[0]?.[1]).toEqual({
      type: FANFIC_SCAN,
      libraryId: 12,
    })
  })

  it('wakeExtensionScan returns false without extension id', () => {
    expect(wakeExtensionScan({ libraryId: 1 })).toBe(false)
    expect(sendMessage).not.toHaveBeenCalled()
  })
})
