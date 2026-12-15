import '@testing-library/jest-dom/vitest'

import { MotionGlobalConfig } from 'motion/react'
import { createElement, type ReactNode } from 'react'
import { beforeEach, vi } from 'vitest'

// jsdom 不渲染动画；motion 的退场仍按 rAF/真实时间推进，切到假计时器的用例会随
// 帧循环是否空闲而时过时不过（如 AnimatePresence mode="wait" 迟迟不挂载新视图）。
// 测试里让动画立即完成。
MotionGlobalConfig.skipAnimations = true

beforeEach(() => {
  vi.useRealTimers()
})

// ── jsdom 缺失的浏览器 API ────────────────────────────────
// cmdk 依赖 ResizeObserver；Radix Select/ScrollArea 依赖 Pointer Capture 与 scrollIntoView。
if (!globalThis.ResizeObserver) {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
}

if (typeof Element !== 'undefined') {
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.setPointerCapture ??= () => {}
  Element.prototype.releasePointerCapture ??= () => {}
  Element.prototype.scrollIntoView ??= () => {}
}

vi.mock('@/shared/hooks/use-theme', () => ({
  useTheme: () => ({ theme: 'light', resolvedTheme: 'light', setTheme: vi.fn() }),
}))

vi.mock('@/shared/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
      onAuthStateChange: vi.fn().mockReturnValue({
        data: { subscription: { unsubscribe: vi.fn() } },
      }),
      signOut: vi.fn().mockResolvedValue({ error: null }),
    },
  },
}))

vi.mock('react-pdf', () => {
  return {
    pdfjs: {
      GlobalWorkerOptions: {
        workerSrc: '',
      },
    },
    Document: ({ children }: { children?: ReactNode }) =>
      createElement('div', { 'data-testid': 'react-pdf-document' }, children),
    Page: ({ pageNumber }: { pageNumber: number }) =>
      createElement(
        'div',
        { 'data-testid': 'react-pdf-page' },
        `PDF Page ${pageNumber}`,
      ),
  }
})
