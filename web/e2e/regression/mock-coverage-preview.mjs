import { launchBrowser, previewUrl } from './support/preview-url.mjs'

export async function checkScenarios(cases, width) {
  const base = previewUrl()
  const browser = await launchBrowser()
  const failures = []
  try {
    // Each test file checks one width (375 phone, 1280 desktop) so it finishes inside the time limit.
    // Every scenario has its own browser context. Three run at once: with more, a page can go seconds without a frame
    // on a busy machine and its clicks time out.
    const queue = cases.map(entry => [width, ...entry])
    await Promise.all(Array.from({ length: 3 }, async () => {
      while (queue.length) {
        const [width, scenario, route, check] = queue.shift()
        const page = await browser.newPage({
          viewport: { width, height: 900 },
          hasTouch: width <= 768,
          reducedMotion: 'reduce',
          serviceWorkers: 'block',
        })
        page.setDefaultTimeout(20_000)
        const started = Date.now()
        const apiRequests = []
        page.on('request', request => {
          if (['xhr', 'fetch'].includes(request.resourceType()) && new URL(request.url()).pathname.startsWith('/api/')) {
            apiRequests.push(request.url())
          }
        })
        try {
          const url = new URL(base)
          // TanStack hash history appends location.search to the fragment before parsing it.
          // Keep mock-scenario alongside tab and the other route parameters in the same query.
          const target = new URL(route, 'https://route.invalid')
          target.searchParams.set('mock-scenario', scenario)
          url.search = ''
          url.hash = target.pathname + target.search + target.hash
          await page.goto(url.href, { timeout: 10_000 })
          await page.waitForURL(current => {
            const actual = new URL(current.hash.slice(1), 'https://route.invalid')
            return actual.pathname === target.pathname &&
              [...target.searchParams].every(([name, value]) => name === 'mock-scenario' || actual.searchParams.get(name) === value)
          }, { timeout: 8_000 })
          await check(page)
          console.log(`通过 ${scenario} @ ${width}px`)
        } catch (error) {
          const visible = await page.locator('body').innerText({ timeout: 1_000 }).catch(() => '无法读取页面')
          // Said at once: the errors collected below are lost when the script runs out of time.
          console.log(`失败 ${scenario} @ ${width}px：${error.message.split('\n')[0]}`)
          const headings = visible.split('\n').filter(line => line.trim()).slice(0, 18).join(' / ')
          failures.push(new Error(
            `${scenario} @ ${width}px (${Date.now() - started}ms) ${page.url()}\n` +
            `接口请求 ${JSON.stringify(apiRequests)}\n页面开头 ${headings}\n页面末尾 ${visible.slice(-3000)}\n${error.message}`,
            { cause: error },
          ))
        } finally {
          await page.close()
        }
      }
    }))
  } finally {
    await browser.close()
  }
  if (failures.length) throw new AggregateError(failures, 'T-769 场景回归失败')
}
