import { useState } from 'react'
import { Cable, Pencil, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Pill, QueryView, Section } from './common'
import { EngineLimit } from './engine-limit'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogTitle } from './ui/dialog'
import { Input } from './ui/input'
import { Switch } from './ui/switch'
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
          className="h-auto min-h-11 w-full justify-between px-2 whitespace-normal aria-pressed:bg-primary/10 aria-pressed:text-primary disabled:text-muted-foreground disabled:opacity-100">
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
      <QueryView query={instances} error={retry => <div className="flex items-center justify-between gap-3 rounded-2xl bg-card px-4 py-2 text-sm" role="alert">
        <span className="min-w-0 [overflow-wrap:anywhere]">无法读取 API 引擎{instances.error?.message && `：${instances.error.message}`}</span>
        <Button variant="outline" size="touch" onClick={retry}>重试</Button></div>}
        empty={<p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground">还没有 API 引擎，添加后即可在派工时选择。</p>}>
        {list => <ul className="space-y-3">{list.map(item => <InstanceRow key={item.id} item={item} edit={edit} />)}</ul>}
      </QueryView>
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
    <li className="space-y-2 rounded-2xl border bg-card px-4 pt-3 pb-2 text-[13px] [overflow-wrap:anywhere]">
      <div className="flex min-h-11 items-center gap-2">
        <h3 className="min-w-0 text-[15px] font-semibold">{item.name}</h3>
        <Pill tone={status === '可用' ? 'success' : status === '已停用' ? 'neutral' : 'warning'}>{status}</Pill>
        <Switch className="mr-1 ml-auto shrink-0 after:-inset-y-3.5" aria-label={'启用' + item.name} checked={item.enabled} disabled={toggle.isPending}
          onCheckedChange={enabled => toggle.mutate({ id: item.id, enabled }, {
            onSuccess: v => toast.success(`${v.name} 已${v.enabled ? '启用' : '停用'}`),
            onError: e => toast.error(`未能${enabled ? '启用' : '停用'}${item.name}：${message(e)}`),
          })} />
      </div>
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
      {confirm ? <div className="flex flex-wrap items-center justify-end gap-2">
        <p className="mr-auto">确定删除「{item.name}」？删除后不能恢复。</p>
        <Button variant="ghost" size="touch" disabled={remove.isPending} onClick={() => setConfirm(false)}>取消</Button>
        <Button variant="destructive" size="touch" disabled={remove.isPending} onClick={() => remove.mutate(item.id, {
          onSuccess: () => toast.success(`已删除${item.name}`),
          onSettled: () => setConfirm(false),
        })}>{remove.isPending ? '删除中…' : '确认删除'}</Button>
      </div> : <div className="-mx-2 flex flex-wrap items-center gap-1 [&>button]:px-2 [&>button]:text-[13px]">
        <Button size="touch" variant="ghost" disabled={test.isPending} onClick={() => test.mutate(item.id)}><Cable />{test.isPending ? '测试中…' : '测试连通'}</Button>
        <Button size="touch" variant="ghost" className="ml-auto" onClick={() => { test.reset(); edit(item) }}><Pencil />编辑</Button>
        <Button size="touch" variant="ghost" className="text-destructive" onClick={() => { remove.reset(); setConfirm(true) }}><Trash2 />删除</Button>
      </div>}
    </li>
  )
}

function InstanceForm({ item, close }: { item?: ApiInstance; close: () => void }) {
  const save = useSaveApiEngine()
  const [error, setError] = useState('')
  return (
    <Dialog open onOpenChange={open => { if (!open && !save.isPending) close() }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto rounded-2xl sm:max-w-md sm:p-6">
        <DialogTitle>{item ? '编辑' : '添加'} API 引擎</DialogTitle>
        <form className="grid min-w-0 gap-4 text-[13px] [&_input]:mt-1.5 [&_input]:h-11" onSubmit={event => {
          event.preventDefault()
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
            protocol: get('protocol') as ApiInstance['protocol'], concurrency, vision: data.get('vision') === 'on', priceIn, priceOut } }, {
            onSuccess: v => { close(); toast.success(`${v.name} 已保存`) },
            onError: e => setError(message(e)),
          })
        }}>
          <label>名称<Input required name="name" maxLength={40} defaultValue={item?.name} /></label>
          <label>接口协议<select className="mt-1.5 h-11 w-full rounded-lg border bg-card px-2" name="protocol" defaultValue={item?.protocol ?? 'openai'}>
            <option value="openai">OpenAI 兼容</option><option value="anthropic">Anthropic</option>
          </select></label>
          <label>接口地址<Input required name="url" type="url" defaultValue={item?.baseUrl} /></label>
          <label>密钥<Input name="secret" required={!item?.hasKey} type="password" autoComplete="new-password"
            placeholder={item?.hasKey ? `已保存${item.keyMasked ? ' ' + item.keyMasked : ''}，留空则保留原密钥` : undefined} /></label>
          <label>模型<Input required name="model" defaultValue={item?.model} /></label>
          <label>并发上限<Input required name="concurrency" type="number" min={1} max={64} step={1} defaultValue={item?.concurrency ?? 1} /></label>
          <div className="flex min-h-11 items-start gap-2.5">
            <input id="api-vision" name="vision" type="checkbox" defaultChecked={item?.vision} aria-describedby="api-vision-hint" className="mt-0.5! h-5! w-5 shrink-0 accent-primary" />
            <div>
              <label htmlFor="api-vision" className="text-[15px]">能看图片</label>
              <p id="api-vision-hint" className="text-xs text-muted-foreground">勾选后，聊天里发的图片会一起交给这个模型。模型不支持图片时不要勾。</p>
            </div>
          </div>
          <fieldset className="min-w-0 space-y-1">
            <legend className="text-[13px]">单价（美元 / 百万 token，只用于记账）</legend>
            <div className="grid grid-cols-2 gap-2 [&_input]:mt-1.5">
              <label className="text-muted-foreground">输入<Input name="priceIn" type="number" inputMode="decimal" min={0} step="any" placeholder="按内置价目表" defaultValue={item?.priceIn || ''} /></label>
              <label className="text-muted-foreground">输出<Input name="priceOut" type="number" inputMode="decimal" min={0} step="any" placeholder="按内置价目表" defaultValue={item?.priceOut || ''} /></label>
            </div>
            <p className="text-xs text-muted-foreground">留空时按模型名用内置价目表。</p>
          </fieldset>
          {error && <p role="alert" className="text-destructive [overflow-wrap:anywhere]">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" size="touch" variant="ghost" disabled={save.isPending} onClick={close}>取消</Button>
            <Button type="submit" size="touch" disabled={save.isPending}>{save.isPending ? '保存中…' : '保存'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
