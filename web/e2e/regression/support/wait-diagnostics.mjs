export async function describeRoles(page, roles) {
  return Promise.all(roles.map(async role => {
    const matches = await page.getByRole(role).all()
    const names = await Promise.all(matches.slice(0, 12).map(locator =>
      locator.ariaSnapshot({ timeout: 1_000 })
        .then(snapshot => snapshot.trim().split('\n')[0])
        .catch(() => '读取时元素已消失'),
    ))
    return `role=${role}（${matches.length}）：${names.join(' | ') || '无'}`
  }))
}

export function waitDiagnostics(page, timeout = 15_000) {
  page.setDefaultTimeout(timeout)

  return async function step(target, action) {
    const started = performance.now()
    try {
      return await action(target)
    } catch (cause) {
      const elapsed = Math.round(performance.now() - started)
      const locator = String(target)
      const roles = new Set(Array.from(locator.matchAll(/getByRole\(['"]([\w-]+)['"]/g), match => match[1]))
      if (roles.has('dialog') || roles.has('alertdialog')) {
        roles.add('dialog')
        roles.add('alertdialog')
      }
      const [similar, snapshot] = await Promise.all([
        describeRoles(page, [...roles]).catch(() => ['无法读取同类元素']),
        page.locator('body').ariaSnapshot({ timeout: 1_000 })
          .catch(() => page.locator('body').innerText({ timeout: 1_000 })
            .catch(error => `无法读取页面内容（${error.message.split('\n')[0]}）`)),
      ])
      const slot = locator.match(/\[data-slot=["']([\w-]+)["']\]/)?.[0]
      const marker = slot || locator.match(/\[data-[\w-]+\]/)?.[0]
      if (marker) {
        const candidates = await page.locator(marker).evaluateAll(elements =>
          elements.slice(0, 12).map(element => ({
            role: element.getAttribute('role'),
            text: element.textContent.trim().slice(0, 160),
          })),
        ).catch(() => null)
        similar.push(`${marker}：${JSON.stringify(candidates)}`)
      }
      throw new Error(
        `等待或操作 ${locator} 失败（${elapsed} ms，${page.url()}）。\n`
        + `${similar.map(line => line + '\n').join('')}页面实际元素：\n${snapshot.slice(0, 6_000) || '暂无可访问元素'}`,
        { cause },
      )
    }
  }
}
