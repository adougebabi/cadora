// cadora: T-594 C2
import { chromium, expect } from '@playwright/test'
import { describeRoles, waitDiagnostics } from './support/wait-diagnostics.mjs'

const base = process.argv[2].replace(/\/$/, '')
const browser = await chromium.launch()

async function checkButton(step, button, variant, width, desktopHeight = '40px') {
  await step(button, target => expect(target).toHaveAttribute('data-button-variant', variant))
  await step(button, target => expect(target).toHaveCSS('min-height', width <= 768 ? '44px' : desktopHeight))
}

async function checkPageWidth(step, page) {
  const { width } = page.viewportSize()
  await step(page.locator('html'), () => expect.poll(() => page.evaluate(() => {
    const root = document.documentElement
    return root.scrollWidth - root.clientWidth
  }), { message: `horizontal overflow at ${width}px on ${page.url()}` }).toBeLessThanOrEqual(0))
}

try {
  for (const width of [390, 500, 768, 1280, 1440]) {
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      hasTouch: width <= 768,
      reducedMotion: 'reduce',
    })
    const step = waitDiagnostics(page)
    const open = path => step(`${base}/#${path}`, url => page.goto(url))
    const button = (scope, name) => scope.getByRole('button', { name, exact: true })

    await open('/settings?section=engines')
    const row = page.getByRole('listitem').filter({ hasText: '云砾编程' }).filter({ has: button(page, '测试连通') })
    const edit = button(row, '编辑')
    const connection = button(row, '测试连通')
    await checkButton(step, connection, 'secondary', width)
    await checkPageWidth(step, page)
    await step(connection, target => expect(target).toHaveCSS('font-size', width <= 768 ? '12px' : '14px'))
    await step(connection, target => target.click())
    await step(row.getByText(/^连接成功 · /), target => expect(target).toBeVisible())
    await checkButton(step, edit, 'ghost', width)
    await step(edit, target => target.click())
    const engineForm = page.getByRole('dialog', { name: '编辑 API 引擎' })
    await step(engineForm.locator('#api-model'), target => expect(target).toHaveValue('deepseek-chat'))
    await page.keyboard.press('Escape')
    await step(engineForm, target => expect(target).toBeHidden())

    await open('/p/mist-tide/group?tab=board')
    await step(page.getByTestId('board-limit-trigger'), target => target.click())
    const quota = page.getByTestId('board-limit-popover')
    const release = button(quota, '解除本地暂停')
    await checkButton(step, release, 'secondary', width)
    await checkPageWidth(step, page)
    await step(release, target => target.click())
    await step(page.getByText('已解除本地暂停，任务会重新排队', { exact: true }), target => expect(target).toBeVisible())
    await step(release, target => expect(target).toBeHidden())

    await open('/p/mist-tide/task/T-91021')
    await step(button(page.getByRole('group', { name: '任务操作' }), '打回修改'), target => target.click())
    const feedback = page.getByRole('dialog', { name: '打回修改 · T-91021' })
    const notes = feedback.getByRole('textbox', { name: '哪里不对、改成什么' })
    await step(notes, target => target.fill('保留第一条意见'))
    await step(button(feedback, '再加一条'), target => target.click())
    await step(notes.nth(1), target => target.fill('移除第二条意见'))
    const remove = button(feedback, '删除第 2 条')
    await checkButton(step, remove, 'danger', width, '32px')
    await checkPageWidth(step, page)
    await step(remove, target => target.click())
    await step(notes, target => expect(target).toHaveCount(1))
    await step(notes, target => expect(target).toHaveValue('保留第一条意见'))
    await step(remove, target => expect(target).toHaveCount(0))
    await page.keyboard.press('Escape')

    await open('/spaces')
    const space = page.getByRole('article').filter({ has: page.getByText('work/R-91086', { exact: true }) })
    const spaceHeading = space.locator(':scope > header > [data-pattern-card-heading]')
    const spaceName = (await step(spaceHeading, heading => heading.innerText())).trim()
    const editSlots = button(space, '修改')
    await checkButton(step, editSlots, 'ghost', width, '32px')
    await checkPageWidth(step, page)
    await step(editSlots, target => target.click())
    const slots = space.getByRole('spinbutton')
    await step(slots, target => expect(target).toHaveValue('3'))
    await step(slots, target => target.fill('0'))
    await step(button(space, '保存'), target => expect(target).toBeDisabled())
    const recommended = button(space, '用建议值')
    await checkButton(step, recommended, 'ghost', width, '32px')
    await step(recommended, target => target.click())
    await step(slots, target => expect(target).toHaveValue('1'))
    await step(button(space, '保存'), target => target.click())
    await step(editSlots, target => expect(target).toBeFocused())
    await step(editSlots, target => target.click())
    await step(slots, target => expect(target).toHaveValue('1'))
    await step(button(space, '取消'), target => target.click())

    const cleanup = button(space, '立即清理')
    await checkButton(step, cleanup, 'danger', width)
    await step(cleanup, target => target.click())
    const spaceNames = (await page.locator('main article[data-pattern-card="wide"] > header > [data-pattern-card-heading]')
      .allTextContents()).map(name => name.trim())
    const dialogs = await describeRoles(page, ['dialog', 'alertdialog'])
    console.log(`t594 ${width}px · mock 空间：${JSON.stringify(spaceNames)}\n${dialogs.join('\n')}`)
    // ConfirmDialog uses alertdialog for destructive actions.
    const confirmation = page.getByRole('alertdialog', { name: `清理空间「${spaceName}」？`, exact: true })
    const keep = button(confirmation, '保留工作区')
    await step(keep, target => expect(target).toBeFocused())
    await step(keep, target => target.click())
    await step(confirmation, target => expect(target).toBeHidden())
    await step(cleanup, target => expect(target).toBeFocused())
    await step(space.getByText('work/R-91086', { exact: true }), target => expect(target).toBeVisible())
    await page.close()
  }
  console.log('t594-core-page-actions: ok')
} finally {
  await browser.close()
}
