export function hasValue(value?: string | null): value is string {
  return !!value?.trim() && !/^(未知|unknown|—|-)$/i.test(value.trim())
}
