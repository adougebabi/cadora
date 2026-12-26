import { useEffect, useId, useRef, useState } from 'react'
import { Cable, CircleAlert, Info, Pencil, Plus, Server, Terminal, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { Pill, QueryView } from '@/components/common'
import { EngineLimit } from '@/components/engine-limit'
import { Action, ActionRow, Card, ConfirmDialog, Control, DirectoryRow, Field, FormOverlay, ModalDialog, PanelSection, SideSheet, SwitchField } from '@/components/patterns'
import { Select, SelectContent, SelectItem, SelectValue } from '@/components/ui/select'
import { useAllBots, useApiEngineEfforts, useApiEngines, useDeleteApiEngine, useDeleteEngine, useEngines, useSaveApiEngine, useSaveEngine, useSetApiEngineEnabled, useSpaces, useTestApiEngine } from '@/lib/queries'
import { apiInstanceLabel, effortLabel, instanceStatus, type ApiInstance, type CustomEngine, type EngineChoice, type Space } from '@/lib/types'

import './api-engine-dialog.css'

const builtinKeys = ['claude', 'codex', 'antigravity']

export function EnginesSettings({ examples }: { examples: readonly CustomEngine[] }) {
  return (
    <div className="grid gap-(--ui-space-24)">
      <BuiltinEngines />
      <ApiEngines />
      <CustomEngines examples={examples} />
    </div>
  )
}

const textAction = '-my-(--ui-space-12) min-h-(--ui-control-h-touch) px-0 text-(length:--ui-text-detail) font-medium whitespace-nowrap text-(--ui-primary-ink) [--button-background:var(--ui-transparent)] [--button-hover:var(--ui-transparent)] hover:underline'

function engineSpaces(spaces: EngineChoice['spaces'] = []) {
  return spaces.filter(space => space.state !== 'missing').map(space => space.name).join('、') || '未绑定空间'
}

function builtinReadiness(engine: EngineChoice, spaces: Space[]) {
  const reports = spaces.flatMap(space => space.engines
    .filter(report => !report.instanceId && report.name === engine.label && report.state !== 'missing')
    .map(report => ({ report, online: space.state === 'online' })))
  if (reports.some(({ online, report }) => online && (report.state === 'ok' || (report.state === 'limited' && report.limitBot)))) return '已就绪'
  if (reports.some(({ online }) => online)) return '未就绪 · 额度受限'
  return reports.length ? '未就绪 · 所在空间未上线' : '未就绪 · 在线空间未检测到'
}

const letterTones = ['bg-(--ui-pill-warning-bg) text-(--ui-warning-ink)', 'bg-(--ui-surface-3) text-(--ui-ink-2)', 'bg-(--ui-user-bubble) text-(--ui-primary-ink)']

function BuiltinEngines() {
  const engines = useEngines()
  const spaces = useSpaces()
  const bots = useAllBots()
  return (
    <QueryView query={engines} empty={<PanelSection title="内置引擎"><p className="text-sm text-muted-foreground">暂无内置引擎</p></PanelSection>}>
      {list => {
        const builtin = list.filter(engine => engine.builtin && !engine.instance && engine.key !== 'api')
        const ordered = [...builtinKeys.flatMap(key => builtin.filter(engine => engine.key === key)), ...builtin.filter(engine => !builtinKeys.includes(engine.key))]
        const reported = spaces.data
        const ready = reported ? ordered.filter(engine => builtinReadiness(engine, reported) === '已就绪').length : undefined
        return (
          <PanelSection title="内置引擎" end={ready != null && <span className="text-(--ui-primary-ink)">{ready} 个已就绪</span>}>
            <ul>
              {ordered.map((engine, index) => {
                const readiness = spaces.data && builtinReadiness(engine, spaces.data)
                const count = bots.data?.filter(bot => {
                  const key = bot.engineKey || bot.engineBinding?.engineKey
                  return bot.enabled && !bot.deleted && (key ? key === engine.key : bot.engine === engine.label)
                }).length
                return (
                  <li key={engine.key}>
                    <DirectoryRow static
                      icon={<span className={`grid size-full place-items-center rounded-(--ui-radius-inset) text-(length:--ui-text-chat) font-bold ${letterTones[index % letterTones.length]}`}>{engine.label.slice(0, 1).toUpperCase()}</span>}
                      title={engine.label}
                      detail={<span className="tabular-nums">订阅 CLI · {count === undefined ? bots.isError ? 'Bot 数量读取失败' : '正在读取 Bot 数量' : `${count} 个 Bot`}{!builtinKeys.includes(engine.key) && ` · ${engineSpaces(engine.spaces)}`}</span>}
                      end={<span role="status" className={readiness === '已就绪' ? undefined : 'font-normal text-(--ui-ink-3)'}>{readiness ?? (spaces.isError ? '空间状态读取失败' : '正在读取空间状态')}</span>} />
                  </li>
                )
              })}
            </ul>
          </PanelSection>
        )
      }}
    </QueryView>
  )
}

function ApiEngines() {
  const instances = useApiEngines()
  const engines = useEngines()
  const spaces = useSpaces()
  const [editing, edit] = useState<ApiInstance | 'new' | null>(null)
  const [opened, open] = useState<ApiInstance['id']>()
  return (
    <PanelSection title="API 实例" end={<Action variant="ghost" className={textAction} onClick={() => edit('new')}>添加引擎</Action>}>
      <QueryView
        query={instances}
        error={retry => (
          <div className="flex flex-wrap items-center justify-between gap-2" role="alert">
            <span className="min-w-0">无法读取 API 引擎{instances.error?.message && `：${instances.error.message}`}</span>
            <Action size="responsive" onClick={retry}>重试</Action>
          </div>
        )}
        empty={<p className="text-(length:--ui-text-2) text-(--ui-ink-3)">还没有 API 引擎，添加后即可在派工时选择</p>}
      >
        {list => {
          const entries = list.map(item => {
            const reports = spaces.data?.flatMap(space => space.engines
              .filter(engine => engine.instanceId === item.key || (!engine.instanceId && engine.name === apiInstanceLabel(item.id)))
              .map(engine => ({ space, engine })))
            const locations = reports?.length ? reports.map(({ space, engine }) => ({ id: space.id, name: space.name, state: engine.state }))
              : engines.data?.find(engine => engine.key === item.key)?.spaces ?? (spaces.data ? [] : undefined)
            return {
              item,
              reports: reports ?? [],
              status: instanceStatus({ instance: item, spaces: locations ?? [] }),
              spaceNames: locations ? engineSpaces(locations) : spaces.isError ? '空间信息读取失败' : '正在读取空间',
            }
          })
          const current = entries.find(entry => entry.item.id === opened)
          return (
            <>
              <ul>
                {entries.map(({ item, status }) => (
                  <li key={item.id}>
                    <DirectoryRow icon={<Server />} title={item.name} aria-haspopup="dialog" onClick={() => open(item.id)}
                      detail={!item.hasKey ? '尚未填写密钥' : <span className="tabular-nums">{item.model || '模型未填写'} · 并发 {item.concurrency}</span>}
                      end={<span className={!item.hasKey ? 'text-(--ui-warning-ink)' : status === '可用' ? undefined : status === '已停用' ? 'font-normal text-(--ui-ink-3)' : 'text-(--ui-warning-ink)'}>
                        {!item.hasKey ? '去配置' : status}
                      </span>} />
                  </li>
                ))}
              </ul>
              <SideSheet open={!!current} onOpenChange={next => { if (!next) open(undefined) }} title={current?.item.name ?? 'API 实例'} description="API 实例">
                {current && <ul><InstanceRow item={current.item} edit={item => { open(undefined); edit(item) }} reports={current.reports} status={current.status} spaceNames={current.spaceNames} /></ul>}
              </SideSheet>
            </>
          )
        }}
      </QueryView>
      {editing && <InstanceForm item={editing === 'new' ? undefined : editing} close={() => edit(null)} />}
    </PanelSection>
  )
}

function CustomEngines({ examples }: { examples: readonly CustomEngine[] }) {
  const engines = useEngines()
  const [editing, edit] = useState<CustomEngine | null>(null)
  const add = () => edit({ key: '', command: '' })
  const custom = (engines.data ?? []).filter((engine): engine is EngineChoice & { custom: CustomEngine } => !!engine.custom)
  return (
    <PanelSection title="自定义 CLI" end={<Action variant="ghost" className={textAction} onClick={add}>添加命令</Action>}>
      <ul>
        {custom.map(engine => (
          <li key={engine.key}>
            <DirectoryRow icon={<Terminal />} title={engine.label} aria-haspopup="dialog" onClick={() => edit(engine.custom)}
              detail={<span className="font-mono">{engine.custom.command}</span>} end={engineSpaces(engine.spaces)} />
          </li>
        ))}
        <li>
          <DirectoryRow icon={<Plus />} title="接入本地命令" detail="在指定空间执行自定义引擎" aria-haspopup="dialog" onClick={add} />
        </li>
      </ul>
      {editing && <EngineSheet key={editing.key || 'new'} initial={editing} examples={examples} onClose={() => edit(null)} />}
    </PanelSection>
  )
}

const message = (e: unknown) => e instanceof Error && e.message ? e.message : '请求失败，请重试'

function InstanceRow({ item, edit, reports, status, spaceNames }: {
  item: ApiInstance
  edit: (item: ApiInstance) => void
  reports: { space: Space; engine: Space['engines'][number] }[]
  status: string
  spaceNames?: string
}) {
  const toggle = useSetApiEngineEnabled()
  const remove = useDeleteApiEngine()
  const test = useTestApiEngine()
  const limit = reports.find(({ engine }) => engine.state === 'limited')
  const [confirm, setConfirm] = useState(false)
  return (
    <li>
      <Card width="full" density="compact" className="border-0 bg-transparent p-0 shadow-none">
        <SwitchField
          id={`api-engine-enabled-${item.id}`}
          label={<span className="flex flex-wrap items-center gap-(--ui-space-8)">
            <span className="font-semibold">{item.name}</span>
            <Pill tone={status === '可用' ? 'success' : status === '已停用' ? 'neutral' : 'warning'}>{status}</Pill>
          </span>}
          aria-label={'启用' + item.name}
          checked={item.enabled}
          disabled={toggle.isPending || confirm}
          onCheckedChange={enabled => toggle.mutate({ id: item.id, enabled }, {
            onSuccess: v => toast.success(`${v.name} 已${v.enabled ? '启用' : '停用'}`),
            onError: e => toast.error(`未能${enabled ? '启用' : '停用'}${item.name}：${message(e)}`),
          })}
        />
        <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">端点 {item.baseUrl || '未填写'}</p>
        <div className="flex flex-wrap gap-x-(--ui-space-12) gap-y-1 text-xs [overflow-wrap:anywhere]">
          <span><span className="text-muted-foreground">模型 </span><span className="text-foreground">{item.model || '未填写'}</span></span>
          <span className="tabular-nums"><span className="text-muted-foreground">并发上限 </span><span className="text-foreground">{item.concurrency}</span></span>
          <span><span className="text-muted-foreground">特性 </span><span className="text-foreground">
            {[item.vision && '能看图片', item.effort !== 'off' && `思考${effortLabel(item.effort)}`].filter(Boolean).join('、') || '文本'}
          </span></span>
          {(item.priceIn > 0 || item.priceOut > 0) && <span className="tabular-nums"><span className="text-muted-foreground">单价　</span>${item.priceIn} / ${item.priceOut}</span>}
          {!item.hasKey && <span className="text-(color:--pill-warning-fg)">密钥未填写</span>}
        </div>
        {spaceNames && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">空间 {spaceNames}</p>}
        {limit && (
          <dl className="text-xs [&>div]:bg-transparent [&>div]:p-0">
            <EngineLimit engine={limit.engine} spaceId={limit.space.id}
              spaceName={reports.length > 1 ? limit.space.name : undefined} instanceName={item.name} compact standardAction />
          </dl>
        )}
        {test.isPending ? <p role="status" className="text-muted-foreground">正在测试连通…</p>
          : test.data?.ok && <p role="status" className="text-muted-foreground">{`连接成功 · ${test.data.latencyMs} ms`}</p>}
        {/* Cadora Iris B 23 测试连通性: a failed test asks what to do next in a centered dialog. */}
        <ModalDialog role="alertdialog" size="sm" showCloseButton={false} title="测试连通性"
          open={test.isError || test.data?.ok === false} onOpenChange={next => { if (!next) test.reset() }}
          footer={<>
            <Action variant="secondary" size="responsive" onClick={() => { test.reset(); edit(item) }}>修改密钥</Action>
            <Action variant="primary" size="responsive" onClick={() => test.mutate(item.id)}>重新测试</Action>
          </>}>
          <div className="grid gap-(--ui-space-16)">
            <div role="alert" className="iris-callout" data-tone="danger">
              <p className="font-bold">{test.isError ? '测试没有完成' : '连接失败'}</p>
              <p>{test.isError ? message(test.error) : test.data?.summary}</p>
            </div>
            <p className="text-(length:--ui-text-3) text-(--iris-muted)">已保留填写的内容，修改后可以再次测试。</p>
          </div>
        </ModalDialog>
        <div className="mt-1 border-t pt-(--ui-space-8)">
          <ConfirmDialog open={confirm} onOpenChange={setConfirm} title="删除引擎"
            description={`删除「${item.name}」后将移除实例和密钥。`}
            error={remove.isError ? message(remove.error) : undefined}
            cancelLabel="保留引擎" confirmLabel="确认删除" busy={remove.isPending}
            onConfirm={() => remove.mutate(item.id, { onSuccess: () => { setConfirm(false); toast.success(`已删除${item.name}`) } })} />
          {(

            <div className="flex flex-wrap items-center gap-(--ui-space-8)">
              <Action variant="secondary" size="responsive" busy={test.isPending} onClick={() => test.mutate(item.id)}><Cable />测试连通</Action>
              <Action variant="ghost" size="responsive" onClick={() => { test.reset(); edit(item) }}><Pencil />编辑</Action>
              <Action variant="destructive" className="ms-auto" disabled={toggle.isPending} onClick={() => { remove.reset(); setConfirm(true) }}>
                <Trash2 />删除
              </Action>
            </div>
          )}
        </div>
      </Card>
    </li>
  )
}

function apiAddressError(address: string) {
  if (!address) return '请填写接口地址'
  if (/^https?:\/\/[^/]/i.test(address) && URL.canParse(address)) {
    const url = new URL(address)
    if (!url.username && !url.password) return undefined
  }
  return '请输入不含登录信息的 HTTP 或 HTTPS 接口地址'
}

function InstanceForm({ item, close }: { item?: ApiInstance; close: () => void }) {
  const [open, setOpen] = useState(true)
  const save = useSaveApiEngine()
  const [error, setError] = useState('')
  const errorRef = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ block: 'nearest' })
  }, [error])
  const [name, setName] = useState(item?.name ?? '')
  const [protocol, setProtocol] = useState<ApiInstance['protocol']>(item?.protocol ?? 'openai')
  const [baseUrl, setBaseUrl] = useState(item?.baseUrl ?? '')
  const [addressTouched, setAddressTouched] = useState(false)
  const [secret, setSecret] = useState('')
  const [model, setModel] = useState(item?.model ?? '')
  const [concurrency, setConcurrency] = useState(String(item?.concurrency ?? 1))
  const [vision, setVision] = useState(item?.vision ?? false)
  const [chosenEffort, setEffort] = useState(item?.effort ?? 'off')
  const efforts = useApiEngineEfforts(model.trim()).data
  // A level the newly typed model does not take goes back to off (the server does the same).
  const effort = chosenEffort === 'off' || chosenEffort === 'auto' || !efforts || efforts.efforts.includes(chosenEffort) ? chosenEffort : 'off'
  const formId = useId()
  const hintId = useId()
  const addressError = addressTouched ? apiAddressError(baseUrl.trim()) : undefined
  const missingFields = [
    !name.trim() && '名称',
    !baseUrl.trim() && '接口地址',
    !item?.hasKey && !secret.trim() && '密钥',
    !model.trim() && '模型',
    !concurrency.trim() && '并发上限',
  ].filter(Boolean)
  return (
    <FormOverlay
      open={open}
      onOpenChange={next => { if (!save.isPending) setOpen(next) }}
      onOpenChangeComplete={next => { if (!next) close() }}
      className="api-engine-dialog"
      title={`${item ? '编辑' : '添加'}引擎`}
      footer={
        <div className="w-full space-y-(--ui-space-8)">
          {missingFields.length > 0 && (
            <p id={hintId} className="flex items-start gap-(--ui-space-4) text-(length:--ui-text-3) font-medium text-(--ui-primary-ink)">
              <Info aria-hidden="true" className="size-(--ui-text-2) shrink-0" />
              <span>请填写{missingFields.join('、')}后保存。</span>
            </p>
          )}
          <ActionRow
            others={[{ variant: 'secondary', size: 'responsive', disabled: save.isPending, onClick: close, children: '取消' }]}
            primary={{
              type: 'submit', form: formId, busy: save.isPending, disabled: missingFields.length > 0, children: '保存',
              'aria-describedby': missingFields.length > 0 ? hintId : undefined,
            }}
          />
        </div>
      }
    >
      <form id={formId} className="space-y-(--ui-space-24)" onSubmit={event => {
        event.preventDefault()
        if (save.isPending) return
        const data = new FormData(event.currentTarget)
        const get = (key: string) => String(data.get(key) ?? '').trim()
        const baseUrl = get('url')
        setAddressTouched(true)
        if (apiAddressError(baseUrl)) {
          const address = event.currentTarget.elements.namedItem('url')
          if (address instanceof HTMLInputElement) address.focus()
          return
        }
        if (missingFields.length > 0) return
        const concurrency = Number(get('concurrency'))
        if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 64) return setError('并发上限要在 1 到 64 之间。')
        // Blank price: 0, which bills by the built-in price table for the model name.
        const priceIn = Number(get('priceIn') || 0)
        const priceOut = Number(get('priceOut') || 0)
        if (!(priceIn >= 0) || !(priceOut >= 0)) return setError('单价不能小于 0。')
        setError('')
        save.mutate({ id: item?.id, input: { name: get('name'), baseUrl, model: get('model'), key: get('secret') || undefined,
          protocol, concurrency, vision, effort, priceIn, priceOut } }, {
          onSuccess: v => { setOpen(false); toast.success(`${v.name} 实例配置已更新`) },
          onError: e => setError(message(e)),
        })
      }}>
        <Field id="api-name" label="名称">
          <Control kind="input" required name="name" maxLength={40} value={name} onChange={e => setName(e.target.value)} />
        </Field>
        <Field id="api-protocol" label="接口协议">
          <Select value={protocol} onValueChange={next => { if (next) setProtocol(next as ApiInstance['protocol']) }}>
            <Control kind="select" id="api-protocol">
              <SelectValue>{protocol === 'anthropic' ? 'Anthropic' : 'OpenAI 兼容'}</SelectValue>
            </Control>
            <SelectContent align="start">
              <SelectItem value="openai">OpenAI 兼容</SelectItem>
              <SelectItem value="anthropic">Anthropic</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Field id="api-url" label="接口地址" error={addressError ? (
          <><CircleAlert aria-hidden="true" className="me-(--ui-space-4) inline size-(--ui-text-2)" />{addressError}</>
        ) : undefined}>
          <Control kind="input" required name="url" type="url" value={baseUrl} onChange={e => setBaseUrl(e.target.value)}
            onBlur={() => setAddressTouched(true)}
            onInvalid={event => {
              event.preventDefault()
              setAddressTouched(true)
              event.currentTarget.focus()
            }} />
        </Field>
        <Field id="api-secret" label="密钥">
          <Control kind="input" name="secret" required={!item?.hasKey} type="password" autoComplete="new-password"
            value={secret} onChange={e => setSecret(e.target.value)}
            placeholder={item?.hasKey ? `已保存${item.keyMasked ? ' ' + item.keyMasked : ''}，留空则保留原密钥` : undefined} />
        </Field>
        <Field id="api-model" label="模型">
          <Control kind="input" required name="model" value={model} onChange={e => setModel(e.target.value)} />
        </Field>
        <Field id="api-concurrency" label="并发上限">
          <Control kind="input" required name="concurrency" type="number" min={1} max={64} step={1} value={concurrency} onChange={e => setConcurrency(e.target.value)} />
        </Field>
        <SwitchField id="api-vision" label="能看图片"
          hint="勾选后，聊天里发的图片会一起交给这个模型。模型不支持图片时不要勾。"
          checked={vision} onCheckedChange={setVision} />
        <Field id="api-effort" label="思考强度" hint={efforts?.known === false
          ? '内置价目表里没有这个模型，列出了全部档位；选模型不支持的档位时，请求会自动去掉这个参数。'
          : '关闭或调低能明显缩短等待、减少 token；只有需要深度推理时才调高。'}>
          <Select value={effort} onValueChange={next => { if (next) setEffort(next) }}>
            <Control kind="select" id="api-effort">
              <SelectValue>{effortLabel(effort, efforts?.off ?? true)}</SelectValue>
            </Control>
            <SelectContent align="start">
              <SelectItem value="off">{efforts && !efforts.off ? '最低（这个模型不能关闭思考）' : '关闭'}</SelectItem>
              {(efforts?.efforts ?? []).map(level => <SelectItem key={level} value={level}>{effortLabel(level)}</SelectItem>)}
              <SelectItem value="auto">模型默认</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <fieldset className="min-w-0 space-y-2">
          <legend>单价（美元 / 百万 token，只用于记账）</legend>
          <div className="grid grid-cols-2 items-start gap-2">
            <div>
              <Field id="api-price-in" label="输入">
                <Control kind="input" name="priceIn" type="number" inputMode="decimal" min={0} step="any" placeholder="按内置价目表" defaultValue={item?.priceIn || ''} />
              </Field>
            </div>
            <div>
              <Field id="api-price-out" label="输出">
                <Control kind="input" name="priceOut" type="number" inputMode="decimal" min={0} step="any" placeholder="按内置价目表" defaultValue={item?.priceOut || ''} />
              </Field>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">留空时按模型名用内置价目表。</p>
        </fieldset>
        {error && <p ref={errorRef} role="alert" className="text-destructive [overflow-wrap:anywhere]">{error}</p>}
      </form>
    </FormOverlay>
  )
}

function EngineSheet({ initial, examples, onClose }: {
  initial: CustomEngine
  examples: readonly CustomEngine[]
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(true)
  const isNew = !initial.key
  const [v, setV] = useState<CustomEngine>(initial)
  const save = useSaveEngine()
  const remove = useDeleteEngine()
  const set = (patch: Partial<CustomEngine>) => setV((x) => ({ ...x, ...patch }))
  return (
    <FormOverlay
      open={open}
      onOpenChange={setOpen}
      onOpenChangeComplete={next => { if (!next) onClose() }}
      title={isNew ? '添加自定义引擎' : '编辑自定义引擎'}
      description={t('engines.hint')}
    >
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault()
          if (save.isPending) return
          save.mutate(
            { key: v.key.trim(), command: v.command.trim(), binary: v.binary?.trim() || undefined, quotaText: v.quotaText?.trim() || undefined, format: v.format || undefined },
            {
              onSuccess: (d) => {
                toast.success(t('engines.saved', { key: d.key }))
                setOpen(false)
              },
              onError: (err) => toast.error(err.message),
            },
          )
        }}
      >
        {isNew && (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">{t('engines.examples')}</p>
            <div className="flex flex-wrap gap-2">
              {examples.map((ex) => (
                <Action key={ex.key} size="compact" onClick={() => setV(ex)}>{ex.key}</Action>
              ))}
            </div>
          </div>
        )}
        <Field id="eng-key" label={t('engines.key')} hint={t('engines.keyHint')}>
          <Control kind="input" required readOnly={!isNew} pattern="[a-z][a-z0-9\-]{0,23}" autoCapitalize="off" spellCheck={false} placeholder="gemini" value={v.key} onChange={(e) => set({ key: e.target.value })} />
        </Field>
        <Field id="eng-cmd" label={t('engines.command')} hint={t('engines.commandHint')}>
          <Control kind="textarea" required rows={3} autoCapitalize="off" spellCheck={false} placeholder="gemini --yolo --skip-trust -p {prompt} < /dev/null" value={v.command} onChange={(e) => set({ command: e.target.value })} />
        </Field>
        <Field id="eng-bin" label={t('engines.binary')} hint={t('engines.binaryHint')}>
          <Control kind="input" autoCapitalize="off" spellCheck={false} placeholder={v.command.trim().split(/\s+/)[0] ?? ''} value={v.binary ?? ''} onChange={(e) => set({ binary: e.target.value })} />
        </Field>
        <Field id="eng-quota" label={t('engines.quota')} hint={t('engines.quotaHint')}>
          <Control kind="input" autoCapitalize="off" spellCheck={false} placeholder="quota|rate limit|429" value={v.quotaText ?? ''} onChange={(e) => set({ quotaText: e.target.value })} />
        </Field>
        <Field id="eng-format" label={t('engines.format')} hint={t('engines.formatHint')}>
          <Select value={v.format ?? ''} onValueChange={(next) => set({ format: (next || '') as CustomEngine['format'] })}>
            <Control kind="select" id="eng-format">
              <SelectValue>
                {v.format === 'claude' ? 'Claude (stream-json)'
                  : v.format === 'codex' ? 'Codex (json)'
                    : v.format === 'opencode' ? 'OpenCode (json)'
                      : v.format === 'antigravity' ? 'Antigravity (stream-json)'
                        : t('engines.formatPlain')}
              </SelectValue>
            </Control>
            <SelectContent align="start">
              <SelectItem value="">{t('engines.formatPlain')}</SelectItem>
              <SelectItem value="claude">Claude (stream-json)</SelectItem>
              <SelectItem value="codex">Codex (json)</SelectItem>
              <SelectItem value="opencode">OpenCode (json)</SelectItem>
              <SelectItem value="antigravity">Antigravity (stream-json)</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <ActionRow
          primary={{ type: 'submit', children: t('engines.save'), disabled: !v.key.trim() || !v.command.trim(), busy: save.isPending }}
          danger={isNew ? undefined : {
            children: t('engines.remove'),
            busy: remove.isPending,
            onClick: () =>
              remove.mutate(v.key, {
                onSuccess: () => {
                  toast.success(t('engines.removed', { key: v.key }))
                  setOpen(false)
                },
                onError: (err) => toast.error(err.message),
              }),
          }}
        />
      </form>
    </FormOverlay>
  )
}

