import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { expect, it, vi } from 'vitest'
import { YaraPackageManager } from './yara-package-manager'

it('validates before activation, confirms once and rereads the active version', async () => {
  const candidate = { id: 'a'.repeat(64), name: 'Reviewed rules', version: 'one', source: 'Local package',
    license: 'MIT', file_count: 2, rule_count: 10 }
  let current: typeof candidate | null = null
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/activate')) current = candidate
    return new Response(JSON.stringify(init?.method === 'POST' && !url.endsWith('/activate')
      ? candidate : { revision: current ? 'new' : 'legacy', current, previous: null }))
  })
  vi.stubGlobal('fetch', fetcher)
  render(<QueryClientProvider client={new QueryClient()}><YaraPackageManager instanceId={5}
    session={{ user: { id: 1, username: 'admin', role: 'admin' }, csrf_token: 'csrf' }} /></QueryClientProvider>)
  await screen.findByText(/Local rule files are active/)
  await userEvent.upload(screen.getByLabelText('YARA package ZIP'), new File(['zip bytes'], 'rules.zip', { type: 'application/zip' }))
  await userEvent.click(screen.getByRole('button', { name: 'Validate package' }))
  await screen.findByText('10 rules compiled successfully on this host.')
  expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/activate'))).toBe(false)
  await userEvent.click(screen.getByRole('button', { name: 'Review activation' }))
  await userEvent.click(screen.getByRole('button', { name: 'Confirm rule change' }))
  await screen.findByText(/Active rules updated/)
  const activations = fetcher.mock.calls.filter(([url]) => String(url).endsWith('/activate'))
  expect(activations).toHaveLength(1)
  expect(JSON.parse(String(activations[0][1]?.body))).toEqual({ expected_revision: 'legacy', package_id: candidate.id })
  expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'GET')).toHaveLength(2)
})
