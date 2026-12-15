import { fireEvent, render, screen } from '@testing-library/react'
import { Bot } from 'lucide-react'
import { describe, expect, it } from 'vitest'

import { EntityIcon } from './EntityIcon'

describe('EntityIcon', () => {
  it('原生 emoji 字符按 codepoint 加载 Fluent 图片，CDN 失败时回退原生字符而不抛错', () => {
    render(<EntityIcon icon="✍️" fallback={Bot} />)

    const img = screen.getByRole('img', { name: 'emoji' })
    expect(img.getAttribute('src')).toMatch(/\/270d\.webp$/)

    fireEvent.error(img)
    expect(screen.getByRole('img', { name: 'emoji' }).textContent).toBe('✍')
  })

  it('codepoint 写法照常加载', () => {
    render(<EntityIcon icon="1F310" fallback={Bot} />)

    expect(screen.getByRole('img', { name: 'emoji' }).getAttribute('src')).toMatch(
      /\/1f310\.webp$/,
    )
  })

  it('既非 codepoint 也非 emoji 的值显示 fallback 图标', () => {
    const { container } = render(<EntityIcon icon="bot" fallback={Bot} />)

    expect(screen.queryByRole('img', { name: 'emoji' })).toBeNull()
    expect(container.querySelector('svg')).not.toBeNull()
  })
})
