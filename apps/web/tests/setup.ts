import { afterAll, afterEach, beforeAll } from 'vitest'
import { setupServer } from 'msw/node'

process.env.TZ = 'Asia/Shanghai'

export const server = setupServer()

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())
