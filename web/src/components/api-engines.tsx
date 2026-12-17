import { useEffect, useRef, useState } from 'react'
import { Cable, Pencil, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Pill, QueryView, Section } from './common'
import { EngineLimit } from './engine-limit'
import { Button } from './ui/button'
import { fitFormPopup } from './ui/form-popup'
import { Dialog, DialogContent, DialogTitle } from './ui/dialog'
import { ActionRow, Card, Control, Field, SwitchField } from './patterns'
import { useApiEngines, useDeleteApiEngine, useEngines, useSaveApiEngine, useSetApiEngineEnabled, useSpaces, useTestApiEngine } from '@/lib/queries'
import { apiInstanceLabel, instanceStatus, unavailable, type ApiInstance } from '@/lib/types'

export function InstanceOptions({ value, select }: { value: string; select: (id: string) => void }) {
  const engines = useEngines()
  const list = engines.data?.filter(e => e.instance)
  if (!list?.length) return null
  return (
    <fieldset className="min-w-0 basis-full space-y-1">
      <legend className="text-[13px] text-muted-foreground">API 引擎</legend>
      {list.map(e => (
        <Button type="button" size="touch" variant="ghost" key={e.key} disabled={unavailable(e)}
          aria-pressed={value === e.key} onClick={() => select(e.key)}
          className="h-auto min-h-11 w-full justify-between px-2 whitespace-normal aria-pressed:bg-primary/10 aria-pressed:text-primary-ink disabled:text-muted-foreground disabled:opacity-100">
          <span className="text-left [overflow-wrap:anywhere]">{e.label}</span>
          <span className={instanceStatus(e) === '额度受限' ? 'shrink-0 text-xs text-(color:--pill-warning-fg)' : 'max-w-1/2 truncate text-xs text-muted-foreground'}>{unavailable(e) ? instanceStatus(e) : e.instance?.model}</span>
        </Button>
      ))}
    </fieldset>
  )
}

export function ApiEngines() {
  const instances = useApiEngines()
  const [editing, edit] = useState<ApiInstance | 'new' | null>(null)
  return (
    <Section title="API 引擎" action={<Button size="touch" onClick={() => edit('new')}><Plus />添加 API 引擎</Button>}>
      <Card>
        <QueryView
          query={instances}
          error={retry => (
            <div className="flex flex-wrap items-center justify-between gap-2" role="alert">
              <span className="min-w-0">无法读取 API 引擎{instances.error?.message && `：${instances.error.message}`}</span>
              <Button variant="outline" size="touch" onClick={retry}>重试</Button>
            </div>
          )}
          empty={<p>还没有 API 引擎，添加后即可在派工时选择。</p>}
        >
          {list => <ul className="divide-y">{list.map(item => <InstanceRow key={item.id} item={item} edit={edit} />)}</ul>}
        </QueryView>
      </Card>
      {editing && <InstanceForm item={editing === 'new' ? undefined : editing} close={() => edit(null)} />}
    </Section>
  )
}

const message = (e: unknown) => e instanceof Error && e.message ? e.message : '请求失败，原因未知'

function InstanceRow({ item, edit }: { item: ApiInstance; edit: (item: ApiInstance) => void }) {
  const engines = useEngines()
  const spaces = useSpaces()
  const toggle = useSetApiEngineEnabled()
  const remove = useDeleteApiEngine()
  const test = useTestApiEngine()
  const found = spaces.data?.flatMap(s => s.engines.filter(e => e.instanceId === item.key || e.name === apiInstanceLabel(item.id)).map(engine => ({ space: s, engine })))
  const limit = found?.find(x => x.engine.state === 'limited') ?? found?.find(x => x.engine.resets?.length)
  const choice = engines.data?.find(e => e.key === item.key)
  const status = instanceStatus({ instance: item, spaces: limit?.engine.state === 'limited' ? [{ id: limit.space.id, name: limit.space.name, state: 'limited' }] : choice?.spaces ?? [] })
  const [confirm, setConfirm] = useState(false)
  return (
    <li className="space-y-2 py-4 first:pt-0 last:pb-0">
      <SwitchField
        id={`api-engine-enabled-${item.id}`}
        label={item.name}
        aria-label={'启用' + item.name}
        checked={item.enabled}
        disabled={toggle.isPending}
        onCheckedChange={enabled => toggle.mutate({ id: item.id, enabled }, {
          onSuccess: v => toast.success(`${v.name} 已${v.enabled ? '启用' : '停用'}`),
          onError: e => toast.error(`未能${enabled ? '启用' : '停用'}${item.name}：${message(e)}`),
        })}
      />
      <Pill tone={status === '可用' ? 'success' : status === '已停用' ? 'neutral' : 'warning'}>{status}</Pill>
      <p className="text-muted-foreground">{item.baseUrl || '接口地址未填写'}</p>
      <div className="flex flex-wrap gap-x-5 gap-y-1">
        <span><span className="text-muted-foreground">模型　</span>{item.model || '未填写'}</span>
        <span><span className="text-muted-foreground">并发上限　</span>{item.concurrency}</span>
        {item.vision && <span>能看图片</span>}
        {(item.priceIn > 0 || item.priceOut > 0) && <span className="tabular-nums"><span className="text-muted-foreground">单价　</span>${item.priceIn} / ${item.priceOut}</span>}
        {!item.hasKey && <span className="text-(color:--pill-warning-fg)">密钥未填写</span>}
      </div>
      {limit && <dl><EngineLimit engine={limit.engine} spaceId={limit.space.id} spaceName={found!.length > 1 ? limit.space.name : undefined} instanceName={item.name} compact /></dl>}
      {test.isPending ? <p role="status" className="text-muted-foreground">正在测试连通…</p>
        : test.isError ? <p role="alert" className="text-destructive">测试没有完成：{message(test.error)}</p>
        : test.data && <p role="status" className={test.data.ok ? 'text-muted-foreground' : 'text-destructive'}>
          {test.data.ok ? `连接成功 · ${test.data.latencyMs} ms` : `连接失败：${test.data.summary}`}
        </p>}
      {remove.isError && !confirm && <p role="alert" className="text-destructive">{message(remove.error)}</p>}
      {confirm ? (
        <div className="space-y-2">
          <p>确定删除「{item.name}」？删除后不能恢复。</p>
          <ActionRow
            align="start"
            others={[{ variant: 'ghost', children: '取消', disabled: remove.isPending, autoFocus: true, onClick: () => setConfirm(false) }]}
            danger={{
              children: '确认删除',
              busy: remove.isPending,
              onClick: () => remove.mutate(item.id, {
                onSuccess: () => toast.success(`已删除${item.name}`),
                onSettled: () => setConfirm(false),
              }),
            }}
          />
        </div>
      ) : (
        <ActionRow
          align="start"
          others={[
            { variant: 'ghost', children: <><Cable />测试连通</>, busy: test.isPending, onClick: () => test.mutate(item.id) },
            { variant: 'ghost', children: <><Pencil />编辑</>, onClick: () => { test.reset(); edit(item) } },
          ]}
          danger={{ children: <><Trash2 />删除</>, onClick: () => { remove.reset(); setConfirm(true) } }}
        />
      )}
    </li>
  )
}

function InstanceForm({ item, close }: { item?: ApiInstance; close: () => void }) {
  const save = useSaveApiEngine()
  const [error, setError] = useState('')
  const errorRef = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ block: 'nearest' })
  }, [error])
  const [vision, setVision] = useState(item?.vision ?? false)
  const [thinking, setThinking] = useState(item?.thinking ?? false)
  return (
    <Dialog open onOpenChange={open => { if (!open && !save.isPending) close() }}>
      <DialogContent ref={fitFormPopup} className="form-popup-dialog flex flex-col overflow-clip rounded-2xl p-0 sm:max-w-md">
        <form className="flex min-h-0 min-w-0 flex-col" onSubmit={event => {
          event.preventDefault()
          if (save.isPending) return
          const data = new FormData(event.currentTarget)
          const get = (key: string) => String(data.get(key) ?? '').trim()
          const baseUrl = get('url')
          if (!URL.canParse(baseUrl) || !/^https?:\/\//i.test(baseUrl) || new URL(baseUrl).username || new URL(baseUrl).password) return setError('请输入不含登录信息的 HTTP 或 HTTPS 接口地址。')
          if (!get('name') || !get('model') || (!item?.hasKey && !get('secret'))) return setError('请填写名称、密钥和模型。')
          const concurrency = Number(get('concurrency'))
          if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 64) return setError('并发上限要在 1 到 64 之间。')
          // Blank price: 0, which bills by the built-in price table for the model name.
          const priceIn = Number(get('priceIn') || 0)
          const priceOut = Number(get('priceOut') || 0)
          if (!(priceIn >= 0) || !(priceOut >= 0)) return setError('单价不能小于 0。')
          setError('')
          save.mutate({ id: item?.id, input: { name: get('name'), baseUrl, model: get('model'), key: get('secret') || undefined,
            protocol: get('protocol') as ApiInstance['protocol'], concurrency, vision, thinking, priceIn, priceOut } }, {
            onSuccess: v => { close(); toast.success(`${v.name} 已保存`) },
            onError: e => setError(message(e)),
          })
        }}>
          <DialogTitle className="shrink-0 px-4 pt-4 pr-14 sm:px-6 sm:pt-6">{item ? '编辑' : '添加'} API 引擎</DialogTitle>
          <div className="form-popup-body space-y-6 px-4 pt-4 pb-4 sm:px-6">
            <Field id="api-name" label="名称">
              <Control kind="input" required name="name" maxLength={40} defaultValue={item?.name} />
            </Field>
            <Field id="api-protocol" label="接口协议">
              <Control kind="select" native name="protocol" defaultValue={item?.protocol ?? 'openai'}>
                <option value="openai">OpenAI 兼容</option>
                <option value="anthropic">Anthropic</option>
              </Control>
            </Field>
            <Field id="api-url" label="接口地址">
              <Control kind="input" required name="url" type="url" defaultValue={item?.baseUrl} />
            </Field>
            <Field id="api-secret" label="密钥">
              <Control kind="input" name="secret" required={!item?.hasKey} type="password" autoComplete="new-password"
                placeholder={item?.hasKey ? `已保存${item.keyMasked ? ' ' + item.keyMasked : ''}，留空则保留原密钥` : undefined} />
            </Field>
            <Field id="api-model" label="模型">
              <Control kind="input" required name="model" defaultValue={item?.model} />
            </Field>
            <Field id="api-concurrency" label="并发上限">
              <Control kind="input" required name="concurrency" type="number" min={1} max={64} step={1} defaultValue={item?.concurrency ?? 1} />
            </Field>
            <SwitchField id="api-vision" label="能看图片"
              hint="勾选后，聊天里发的图片会一起交给这个模型。模型不支持图片时不要勾。"
              checked={vision} onCheckedChange={setVision} />
            <SwitchField id="api-thinking" label="思考模式"
              hint="默认关闭，可大幅减少输出 token 消耗与等待时间；仅在需要深度推理时开启。"
              checked={thinking} onCheckedChange={setThinking} />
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
          </div>
          <ActionRow
            others={[{ variant: 'ghost', disabled: save.isPending, onClick: close, children: '取消' }]}
            primary={{ type: 'submit', busy: save.isPending, children: '保存' }}
            className="shrink-0 px-4 pt-2 pb-4 sm:px-6 sm:pb-6"
          />
        </form>
      </DialogContent>
    </Dialog>
  )
}
