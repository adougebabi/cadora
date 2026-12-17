import { useRender } from '@base-ui/react/use-render'
import { cloneElement, useId, type ComponentProps, type ReactElement, type ReactNode } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { SelectTrigger } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import './field.css'

type FieldControlProps = Pick<ComponentProps<'input'>, 'id' | 'aria-invalid' | 'aria-describedby'>

type FieldProps = Omit<useRender.ComponentProps<'div'>, 'id' | 'children'> & {
  id: string
  label: ReactNode
  hint?: ReactNode
  error?: ReactNode
  children: ReactElement<FieldControlProps>
}

export function Field({ id, label, hint, error, children, render, ...props }: FieldProps) {
  const hintId = hint != null ? `${id}-hint` : undefined
  const errorId = error != null ? `${id}-error` : undefined
  const descriptions = [children.props['aria-describedby'], hintId, errorId].filter(Boolean).join(' ')

  return useRender({
    defaultTagName: 'div',
    render,
    props: {
      ...props,
      'data-pattern-field': '',
      children: (
        <>
          <Label htmlFor={id}>{label}</Label>
          {cloneElement(children, {
            id,
            'aria-invalid': errorId ? true : children.props['aria-invalid'],
            'aria-describedby': descriptions || undefined,
          })}
          {hintId && <div id={hintId} data-pattern-field-hint="">{hint}</div>}
          {errorId && <div id={errorId} data-pattern-field-error="" role="alert">{error}</div>}
        </>
      ),
    },
  })
}

type ControlProps =
  | ({ kind: 'input' } & ComponentProps<typeof Input>)
  | ({ kind: 'textarea' } & ComponentProps<typeof Textarea>)
  | ({ kind: 'select'; native?: false } & ComponentProps<typeof SelectTrigger>)
  | ({ kind: 'select'; native: true } & ComponentProps<'select'>)

/** A native select or the trigger inside a ui/select Select root. */
export function Control(props: ControlProps) {
  switch (props.kind) {
    case 'input': {
      const { kind, ...input } = props
      return <Input {...input} data-pattern-control={kind} />
    }
    case 'textarea': {
      const { kind, ...textarea } = props
      return <Textarea {...textarea} data-pattern-control={kind} />
    }
    case 'select': {
      if (props.native) {
        const { kind, native: _native, ...select } = props
        return <select {...select} data-pattern-control={kind} />
      }
      const { kind, native: _native, ...trigger } = props
      return <SelectTrigger {...trigger} data-pattern-control={kind} />
    }
  }
}

type SwitchFieldProps = Omit<ComponentProps<typeof Switch>, 'children' | 'defaultChecked' | 'nativeButton'> & {
  id: string
  label: ReactNode
  hint?: ReactNode
  checked: boolean
  onCheckedChange: NonNullable<ComponentProps<typeof Switch>['onCheckedChange']>
}

export function SwitchField({
  id,
  label,
  hint,
  checked,
  onCheckedChange,
  disabled,
  render = <button type="button" />,
  'aria-label': ariaLabel,
  'aria-labelledby': labelledBy,
  'aria-describedby': describedBy,
  ...props
}: SwitchFieldProps) {
  const labelId = useId()
  const hintId = hint != null ? `${labelId}-hint` : undefined
  return (
    <div data-pattern-switch-field="">
      <div data-pattern-switch-copy="">
        <Label id={labelId} htmlFor={id}>{label}</Label>
        {hintId && <div id={hintId} data-pattern-field-hint="">{hint}</div>}
      </div>
      <Switch
        {...props}
        id={id}
        render={render}
        nativeButton
        data-pattern-switch=""
        aria-label={ariaLabel}
        aria-labelledby={labelledBy ?? (ariaLabel ? undefined : labelId)}
        aria-describedby={[describedBy, hintId].filter(Boolean).join(' ') || undefined}
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={disabled}
      />
    </div>
  )
}
