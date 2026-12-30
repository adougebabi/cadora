import { useState } from 'react'

// Review notes belong to the reviewer. Never put notes or decisions in a share link.
export function ReviewNotes({ name, checks, scope }: { name: string; checks: string[]; scope: string }) {
  const key = 'cadora.review.v1.' + scope
  const [record, save] = useState<{ checked: string[]; note: string; outcome: string }>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? 'null')
      if (Array.isArray(saved?.checked) && typeof saved.note === 'string' && typeof saved.outcome === 'string')
        return { ...saved, checked: checks.filter((check) => saved.checked.includes(check)) }
    } catch {
      /* An unavailable local store should not block review. */
    }
    return { checked: [], note: '', outcome: '待评审' }
  })
  const [persisted, setPersisted] = useState(true)
  function update(change: Partial<typeof record>) {
    const next = { ...record, ...change }
    save(next)
    try {
      localStorage.setItem(key, JSON.stringify(next))
      setPersisted(true)
    } catch {
      setPersisted(false)
    }
  }
  function download() {
    const lines = [
      '# ' + name + ' · ' + record.outcome,
      '',
      location.href,
      '',
      ...checks.map((s) => '- [' + (record.checked.includes(s) ? 'x' : ' ') + '] ' + s),
      '',
      record.note,
    ]
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/markdown' }))
    a.download = 'Cadora-' + name + '-评审.md'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 500)
  }
  return (
    <details className="review-notes">
      <summary>
        评审记录　{record.checked.length} / {checks.length}　·　{record.outcome}
      </summary>
      <div>
        {checks.map((s) => (
          <label key={s}>
            <input
              type="checkbox"
              checked={record.checked.includes(s)}
              onChange={(e) =>
                update({
                  checked: e.target.checked ? [...record.checked, s] : record.checked.filter((v) => v !== s),
                })
              }
            />
            {s}
          </label>
        ))}
        <select
          aria-label="评审结论"
          value={record.outcome}
          onChange={(e) => update({ outcome: e.target.value })}
        >
          <option>待评审</option>
          <option>需要调整</option>
          <option>已确认</option>
        </select>
        <button onClick={download}>导出记录</button>
      </div>
      <textarea
        aria-label="反馈"
        rows={2}
        placeholder="记录问题、操作路径或调整意见"
        value={record.note}
        onChange={(e) => update({ note: e.target.value })}
      />
      <small>
        {persisted ? '仅保存在当前浏览器，复制链接不含评审记录。' : '当前浏览器无法保存，请在离开前导出记录。'}
      </small>
    </details>
  )
}
