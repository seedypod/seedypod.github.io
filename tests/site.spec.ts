import { test, expect } from '@playwright/test'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
function routes(dir = 'content', prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? routes(path.join(dir, e.name), prefix + '/' + e.name)
      : e.name.endsWith('.mdx')
        ? [prefix + (e.name === 'index.mdx' ? '' : '/' + e.name.replace('.mdx', '')) + '/']
        : [],
  )
}
const pages = ['/', ...routes()]
// Plant pages come from one template in import-docs.mjs. Each renders in its own
// test below; the whole-site walks check links and anchors on a few.
const plantSample = ['/plants/', '/plants/basil/', '/plants/cucumber/', '/plants/sorrel/']
const walked = (route: string) => !route.startsWith('/plants/') || plantSample.includes(route)
for (const route of pages)
  test(`renders ${route}`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    const response = await page.goto(route)
    expect(response?.status()).toBe(200)
    await expect(page.locator('h1')).toBeVisible()
    await page.locator('body').click({ position: { x: 1, y: 1 } })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    )
    const images = page.locator('img').filter({ visible: true })
    for (const image of await images.all()) {
      await image.scrollIntoViewIfNeeded()
      await expect(image).toHaveJSProperty('complete', true)
      expect(await image.evaluate((e: HTMLImageElement) => e.naturalWidth)).toBeGreaterThan(0)
    }
    expect(errors).toEqual([])
  })
test('all internal links and fragments resolve', async ({ page, request }) => {
  test.setTimeout(120000)
  const links = new Set<string>()
  // A page can have dozens of fragment links. Read its targets once during the walk.
  const targets = new Map<string, Set<string>>()
  async function visit(route: string) {
    expect((await page.goto(route))?.status(), route).toBe(200)
    const ids = new Set(await page.locator('[id]').evaluateAll((nodes) => nodes.map((n) => n.id)))
    targets.set(route, ids)
    return ids
  }
  for (const route of pages.filter(walked)) {
    await visit(route)
    for (const h of await page
      .locator('a[href]')
      .evaluateAll((es) => es.map((e) => (e as HTMLAnchorElement).getAttribute('href')!))) {
      if (h.startsWith('/') && !h.startsWith('//')) links.add(h)
      else if (h.startsWith('#')) links.add(route + h)
    }
  }
  for (const href of links) {
    const [p, fragment] = href.split('#')
    if (fragment) {
      const ids = targets.get(p) ?? (await visit(p))
      expect(ids.has(decodeURIComponent(fragment)), href).toBe(true)
    } else if (!targets.has(p)) {
      expect((await request.get(p)).status(), href).toBe(200)
    }
  }
})
test('homepage navigation and keyboard access', async ({ page }) => {
  await page.goto('/')
  await page.keyboard.press('Tab')
  await expect(page.getByText('Skip to content')).toBeFocused()
  await page.getByRole('link', { name: 'Get started', exact: false }).first().click()
  await expect(page.locator('h1')).toHaveText('Get started')
})
test('no pre-hardware banner, and getting started still says to back up the stock card', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.getByText(/pre-hardware/i)).toHaveCount(0)
  await page.goto('/getting-started/')
  await expect(page.getByText(/pre-hardware/i)).toHaveCount(0)
  await expect(page.getByText('back up the stock microSD card')).toBeVisible()
})
test('search finds an indexed guide', async ({ page }) => {
  await page.goto('/getting-started/')
  if (await page.getByRole('button', { name: 'Menu', exact: true }).isVisible())
    await page.getByRole('button', { name: 'Menu', exact: true }).click()
  const input = page.getByRole('combobox').filter({ visible: true })
  await input.fill('Lovelace')
  const hit = page
    .locator('a[href*="/core/home-assistant/"]')
    .filter({ visible: true })
    .filter({ hasText: /Lovelace/i })
    .first()
  await expect(hit).toBeVisible({ timeout: 15000 })
  await hit.click()
  await expect(page).toHaveURL(/core\/home-assistant/)
})
test('docs search index paths and anchors resolve', async ({ page, request }) => {
  test.setTimeout(120000)
  const response = await request.get('/search-index.json')
  expect(response.status()).toBe(200)
  const index: {
    version: number
    base: string
    pages: { path: string; headings: { anchor: string }[] }[]
  } = await response.json()
  expect(index.version).toBe(1)
  expect(index.base).toBe('https://seedypod.github.io')
  expect(index.pages.length).toBeGreaterThan(0)
  expect(index.pages.map((p) => p.path)).toContain('/getting-started/')
  for (const [route, anchor] of [
    ['/core/maintenance/', 'garden-activity-and-plant-history'],
    ['/core/maintenance/', 'restart-one-camera'],
    ['/core/schedules/', 'did-the-pump-run'],
    ['/ios/', 'garden-alerts-and-watering-live-activity'],
  ]) {
    expect(index.pages.find((p) => p.path === route)?.headings.map((h) => h.anchor)).toContain(
      anchor,
    )
  }
  for (const { path: route, headings } of index.pages.filter((p) => walked(p.path))) {
    expect((await page.goto(route))?.status(), route).toBe(200)
    const missing = await page.evaluate(
      (ids) => ids.filter((id) => !document.getElementById(id)),
      headings.map((h) => h.anchor),
    )
    expect(missing, route).toEqual([])
  }
})
test('docs sidebar navigation works', async ({ page }) => {
  await page.goto('/getting-started/')
  const menu = page.getByRole('button', { name: 'Menu', exact: true })
  if (await menu.isVisible()) await menu.click()
  await page
    .getByRole('button', { name: 'Install', exact: true })
    .filter({ visible: true })
    .first()
    .click()
  await page
    .getByRole('link', { name: 'Start here: back up and choose', exact: true })
    .filter({ visible: true })
    .first()
    .click()
  await expect(page).toHaveURL(/core\/installation/)
  await expect(page.locator('h1')).toHaveText('Install seedypod on a Gardyn')
})
test('URLs linked from the core README and API resolve', async ({ request }) => {
  for (const url of [
    '/getting-started/',
    '/core/',
    '/developers/',
    '/developers/api',
    '/developers/api/',
  ])
    expect((await request.get(url)).status(), url).toBe(200)
})
test('knowledge anchors cited by the core web UI exist', async ({ page }) => {
  // core's cite() (src/care/knowledge.ts) links these with GitHub's heading slug.
  for (const [route, ids] of [
    [
      '/knowledge/nutrients/gardyn-feeding-guidance/',
      ['gardyn-feeding-guidance', 'plant-food', 'tank-cadence', 'ph-and-ec'],
    ],
    [
      '/knowledge/nutrients/community-nutrients/',
      ['doses-owners-use-on-a-gardyn', 'targets-owners-report'],
    ],
    [
      '/knowledge/watering/schedules/',
      [
        'seedlings',
        'young-plants',
        'mature-greens-and-herbs',
        'large-or-fruiting-plants',
        'judging-a-schedule',
      ],
    ],
    ['/knowledge/plants/thinning/', ['sprouts-to-keep']],
  ] as const) {
    await page.goto(route)
    const missing = await page.evaluate(
      (ids) => ids.filter((id) => !document.getElementById(id)),
      [...ids],
    )
    expect(missing, route).toEqual([])
  }
})
test('plant pages give each pod its sprout count and are searchable', async ({ page, request }) => {
  await page.goto('/plants/basil/')
  await expect(page.locator('main')).toContainText('Keep 3 sprouts per pod')
  await page.goto('/plants/arugula/')
  await expect(page.locator('main')).toContainText('Don’t thin')
  await expect(page.locator('main a[href="/knowledge/plants/thinning/"]')).toBeVisible()
  const index = await (await request.get('/search-index.json')).json()
  const basil = index.pages.find((p: { path: string }) => p.path === '/plants/basil/')
  expect(basil).toMatchObject({ title: 'Basil', section: 'Plants' })
  expect(basil.keywords).toContain('Ocimum basilicum')
})
test('operations notes are published and link their trace CSVs on GitHub', async ({ page }) => {
  await page.goto('/knowledge/')
  await expect(page.locator('main a[href="/knowledge/operations/"]')).toBeVisible()
  await page.goto('/knowledge/operations/')
  for (const note of [
    'pump-safety-limits',
    'pump-wet-trace-2026-11-16',
    'pump-dry-trace-2026-11-16',
  ])
    await expect(page.locator(`main a[href="/knowledge/operations/${note}/"]`)).toBeVisible()
  // Non-note files stay in core: the import links them at the pinned commit.
  for (const trace of ['wet', 'dry']) {
    await page.goto(`/knowledge/operations/pump-${trace}-trace-2026-11-16/`)
    await expect(page.getByRole('link', { name: 'CSV', exact: true })).toHaveAttribute(
      'href',
      new RegExp(
        `^https://github\\.com/seedypod/core/blob/[0-9a-f]{40}/knowledge/operations/pump-${trace}-trace-2026-11-16\\.csv$`,
      ),
    )
  }
})
test('API reference renders every OpenAPI operation', async ({ page }) => {
  const spec = JSON.parse(readFileSync('public/openapi.json', 'utf8'))
  const count = Object.values(spec.paths).flatMap((p) => Object.keys(p as object)).length
  await page.goto('/developers/api/')
  await expect(page.locator('details.api-op')).toHaveCount(count)
  const runOnce = page.locator('details#pump-runOnce')
  await runOnce.locator('summary').click()
  await expect(runOnce).toContainText('durationS')
})
test('all ADRs are listed in the sidebar', async ({ page }) => {
  await page.goto('/developers/adr/')
  const adrs = readdirSync('content/developers/adr').filter((f) => /^\d{4}-/.test(f))
  expect(adrs.length).toBeGreaterThan(0)
  for (const f of adrs) {
    const href = `/developers/adr/${f.replace('.mdx', '')}/`
    await expect(page.locator(`main a[href="${href}"]`)).toHaveCount(1)
  }
})
test('custom 404 export exists', async ({ request }) => {
  const response = await request.get('/this-page-does-not-exist/')
  expect(response.status()).toBe(404)
})
test('web UI screenshot enlarges and closes', async ({ page }) => {
  await page.goto('/core/')
  const name =
    'seedypod home screen: the tower in 3D under its lit grow light, with light, tank and air readings in the sidebar'
  const image = page.getByRole('img', { name })
  await image.scrollIntoViewIfNeeded()
  await expect(image).toHaveJSProperty('complete', true)
  // Nextra adds this control only after the image and zoom handler are ready.
  await expect(
    page.getByRole('button', { name: `Expand image: ${name}`, exact: true }),
  ).toBeAttached()
  await image.click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(page.getByRole('dialog').locator('img')).toHaveJSProperty('naturalWidth', 2880)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).not.toBeVisible()
})
test('homepage overview video has its poster and an MP4 the manifest vouches for', async ({
  page,
  request,
}) => {
  await page.goto('/')
  const video = page.getByRole('region', { name: 'Meet your tower.' }).locator('video')
  await expect(video).toHaveAttribute('poster', '/media/seedypod-overview.png')
  await expect(video).toHaveAttribute('aria-label', 'Your garden, your rules.')
  const poster = await request.get('/media/seedypod-overview.png')
  expect(poster.status()).toBe(200)
  // Playwright's Chromium has no H.264 decoder, so check the file rather than play it.
  const src = await video.locator('source').getAttribute('src')
  const mp4 = await request.get(src!)
  expect(mp4.status()).toBe(200)
  expect(mp4.headers()['content-type']).toBe('video/mp4')
  const { assets } = JSON.parse(readFileSync('capture/manifest.json', 'utf8'))
  const asset = assets.find((a: { output: string }) => a.output === 'seedypod-overview.mp4')
  expect((await mp4.body()).length).toBe(asset.bytes)
  expect(asset.durationSeconds).toBeGreaterThan(30)
})
test('docs theme preference persists', async ({ page }) => {
  await page.goto('/getting-started/')
  const menu = page.getByRole('button', { name: 'Menu', exact: true })
  if (await menu.isVisible()) await menu.click()
  await page.getByTitle('Change theme').filter({ visible: true }).first().click()
  await page.getByRole('option', { name: 'Light', exact: true }).click()
  await expect(page.locator('html')).toHaveClass(/light/)
  await page.reload()
  await expect(page.locator('html')).toHaveClass(/light/)
})
for (const [route, count] of [['/developers/architecture/', 1]] as const) {
  test(`Mermaid diagrams render accessibly on ${route}`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    await page.goto(route)
    const diagrams = page.locator('.docs-diagram')
    await expect(diagrams).toHaveCount(count, { timeout: 30000 })
    for (const diagram of await diagrams.all()) {
      await diagram.scrollIntoViewIfNeeded()
      await expect(diagram.locator('svg')).toBeVisible({ timeout: 30000 })
      await expect(diagram.locator('title')).not.toBeEmpty()
      await expect(diagram.locator('desc')).not.toBeEmpty()
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    )
    expect(errors).toEqual([])
  })
}
