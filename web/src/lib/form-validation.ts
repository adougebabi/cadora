type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement

function validationMessage(field: Field) {
  const validity = field.validity
  if (validity.customError) return field.validationMessage
  if (validity.valueMissing) return field instanceof HTMLSelectElement ? '请选择一项。' : '请填写此字段。'
  if (validity.badInput) return '请输入有效的数字。'
  if (validity.typeMismatch) return field.type === 'email' ? '请输入有效的邮箱地址。' : '请输入完整的网址。'
  if (validity.tooShort) return `至少输入 ${field.getAttribute('minlength')} 个字符。`
  if (validity.tooLong) return `最多输入 ${field.getAttribute('maxlength')} 个字符。`
  if (validity.rangeUnderflow) return `请输入不小于 ${field.getAttribute('min')} 的数值。`
  if (validity.rangeOverflow) return `请输入不大于 ${field.getAttribute('max')} 的数值。`
  if (validity.stepMismatch) return '请输入符合步长要求的数值。'
  if (validity.patternMismatch) return field.title || '请按字段要求的格式填写。'
  return '请检查此字段的内容。'
}

export function localizeFormValidation() {
  const errors = new WeakMap<Field, { element: HTMLElement; invalid: string | null }>()
  let sequence = 0

  function clear(field: Field) {
    const error = errors.get(field)
    if (!error) return
    const descriptions = (field.getAttribute('aria-describedby') ?? '').split(/\s+/)
      .filter(id => id && id !== error.element.id)
    if (descriptions.length) field.setAttribute('aria-describedby', descriptions.join(' '))
    else field.removeAttribute('aria-describedby')
    if (error.invalid == null) field.removeAttribute('aria-invalid')
    else field.setAttribute('aria-invalid', error.invalid)
    error.element.remove()
    errors.delete(field)
  }

  function isField(target: EventTarget | null): target is Field {
    return target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement
  }

  const focusPending = new WeakSet<HTMLFormElement>()
  document.addEventListener('invalid', event => {
    const field = event.target
    if (!isField(field) || event.defaultPrevented) return
    event.preventDefault()
    clear(field)
    const element = document.createElement('span')
    element.id = `native-field-error-${++sequence}`
    element.dataset.nativeFieldError = ''
    element.setAttribute('role', 'alert')
    element.textContent = validationMessage(field)
    const fieldGroup = field.closest('[data-pattern-field]')
    if (fieldGroup) fieldGroup.append(element)
    else (field.closest('label') ?? field).after(element)
    errors.set(field, { element, invalid: field.getAttribute('aria-invalid') })
    field.setAttribute('aria-invalid', 'true')
    const describedBy = field.getAttribute('aria-describedby')
    field.setAttribute('aria-describedby', describedBy ? `${describedBy} ${element.id}` : element.id)
    const form = field.form
    if (!form || focusPending.has(form)) return
    focusPending.add(form)
    queueMicrotask(() => {
      focusPending.delete(form)
      field.focus()
    })
  }, true)

  function clearValid(event: Event) {
    const field = event.target
    if (isField(field) && field.validity.valid) clear(field)
  }

  document.addEventListener('input', clearValid, true)
  document.addEventListener('change', clearValid, true)
  document.addEventListener('reset', event => {
    if (event.target instanceof HTMLFormElement) {
      for (const field of event.target.elements) {
        if (isField(field)) clear(field)
      }
    }
  }, true)
}
