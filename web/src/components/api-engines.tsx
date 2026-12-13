import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Cable, Pencil, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Pill, QueryView, Section } from './common'
import { EngineLimit } from './engine-limit'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogTitle } from './ui/dialog'
import { Input } from './ui/input'
import { Switch } from './ui/switch'
import { useEngines, useSpaces } from '@/lib/queries'
import { instanceStatus, unavailable, type ApiInstance } from '@/lib/types'
import { listInstances, testInstance, updateInstance } from '@/mock/api'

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
  const engines = useQuery({ queryKey: ['engines', 'instances'], queryFn: listInstances, retry: false })
  const qc = useQueryClient()
  const [editing, edit] = useState<ApiInstance | null>(null)
  const save = (item: ApiInstance, remove = false) => {
    qc.setQueryData(['engines', 'instances'], updateInstance(item, remove))
    void qc.invalidateQueries()
  }
  return (
    <Section title="API 引擎" action={<Button size="touch" onClick={() => edit({
      id: '', name: '', baseUrl: '', model: '', concurrency: 1, enabled: true, protocol: 'openai', hasKey: false,
    })}><Plus />添加 API 引擎</Button>}>
      <QueryView query={engines} error={retry => <div className="flex items-center justify-between rounded-2xl bg-card px-4 py-2 text-sm" role="alert">无法读取 API 引擎<Button variant="outline" size="touch" onClick={retry}>重试</Button></div>}
        empty={<p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground">还没有 API 引擎，添加后即可在派工时选择。</p>}>
        {list => <ul className="space-y-3">{list.map(e => e.instance &&
          <InstanceRow key={[e.key, e.instance.baseUrl, e.instance.model].join(':')} item={e.instance} status={instanceStatus(e)} edit={edit} save={save} />)}</ul>}
      </QueryView>
      {editing && <InstanceForm item={editing} close={() => edit(null)} save={save} />}
    </Section>
  )
}

type Save = (item: ApiInstance, remove?: boolean) => void

function InstanceRow({ item, status, edit, save }: {
  item: ApiInstance; status: string; edit: (item: ApiInstance) => void; save: Save
}) {
  const spaces = useSpaces()
  const limit = spaces.data?.find(s => s.id === item.quotaSpace)?.engines.find(e => e.instanceId === item.id)
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState('')
  const test = async () => {
    setResult('测试中…')
    try {
      await testInstance(item)
      setResult('连接成功')
    } catch (e) { setResult('连接失败，' + (e as Error).message) }
  }
  return (
    <li className="space-y-2 rounded-2xl border bg-card px-4 pt-3 pb-2 text-[13px] [overflow-wrap:anywhere]">
      <div className="flex min-h-11 items-center gap-2">
        <h3 className="text-[15px] font-semibold">{item.name}</h3>
        <Pill tone={status === '可用' ? 'success' : status === '额度受限' ? 'warning' : 'neutral'}>{status}</Pill>
        <Switch className="mr-1 ml-auto after:-inset-y-3.5" aria-label={'启用' + item.name} checked={item.enabled}
          onCheckedChange={enabled => save({ ...item, enabled })} />
      </div>
      <p className="text-muted-foreground">{item.baseUrl}</p>
      <div className="flex flex-wrap gap-x-5 gap-y-1">
        <span><span className="text-muted-foreground">模型　</span>{item.model}</span>
        <span><span className="text-muted-foreground">并发上限　</span>{item.concurrency}</span>
      </div>
      {limit && (limit.state === 'limited' || limit.resets?.length) ? <dl><EngineLimit engine={limit} spaceId={item.quotaSpace!} instanceName={item.name} compact /></dl> : null}
      {result && <p role="status" className={result.startsWith('连接失败') ? 'text-destructive' : 'text-muted-foreground'}>{result}</p>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {confirm ? <div className="flex flex-wrap items-center justify-end gap-2">
        <p className="mr-auto">确定删除「{item.name}」？</p>
        <Button variant="ghost" size="touch" onClick={() => setConfirm(false)}>取消</Button>
        <Button variant="destructive" size="touch" onClick={() => {
          try { save(item, true) } catch (e) { setError((e as Error).message); setConfirm(false) }
        }}>确认删除</Button>
      </div> : <div className="-mx-2 flex flex-wrap items-center gap-1 [&>button]:px-2 [&>button]:text-[13px]">
        <Button size="touch" variant="ghost" disabled={result === '测试中…'} onClick={test}><Cable />测试连通</Button>
        <Button size="touch" variant="ghost" className="ml-auto" onClick={() => { setResult(''); edit(item) }}><Pencil />编辑</Button>
        <Button size="touch" variant="ghost" className="text-destructive" onClick={() => { setError(''); setConfirm(true) }}><Trash2 />删除</Button>
      </div>}
    </li>
  )
}

function InstanceForm({ item, close, save }: { item: ApiInstance; close: () => void; save: Save }) {
  const [error, setError] = useState('')
  return (
    <Dialog open onOpenChange={open => { if (!open) close() }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto rounded-2xl sm:max-w-md sm:p-6">
        <DialogTitle>{item.id ? '编辑' : '添加'} API 引擎</DialogTitle>
        <form className="grid min-w-0 gap-4 text-[13px] [&_input]:mt-1.5 [&_input]:h-11" onSubmit={event => {
          event.preventDefault()
          const data = new FormData(event.currentTarget)
          const get = (key: string) => String(data.get(key) ?? '').trim()
          const baseUrl = get('url')
          if (!URL.canParse(baseUrl) || !/^https?:\/\//i.test(baseUrl) || new URL(baseUrl).username || new URL(baseUrl).password) return setError('请输入不含登录信息的 HTTP 或 HTTPS 接口地址。')
          if (!get('name') || !get('model') || (!item.hasKey && !get('secret'))) return setError('请填写名称、密钥和模型。')
          try {
            save({ ...item, id: item.id || 'api-' + crypto.randomUUID(), name: get('name'), baseUrl, model: get('model'),
              protocol: get('protocol') as ApiInstance['protocol'], concurrency: Number(get('concurrency')), hasKey: true })
            close()
            toast.success('API 引擎已保存')
          } catch (e) { setError((e as Error).message) }
        }}>
          <label>名称<Input required name="name" maxLength={48} defaultValue={item.name} /></label>
          <label>接口协议<select className="mt-1.5 h-11 w-full rounded-lg border bg-card px-2" name="protocol" defaultValue={item.protocol}>
            <option value="openai">OpenAI 兼容</option><option value="anthropic">Anthropic</option>
          </select></label>
          <label>接口地址<Input required name="url" type="url" defaultValue={item.baseUrl} /></label>
          <label>密钥<Input name="secret" required={!item.hasKey} type="password" autoComplete="new-password" placeholder={item.hasKey ? '已保存，留空则保留原密钥' : undefined} /></label>
          <label>模型<Input required name="model" defaultValue={item.model} /></label>
          <label>并发上限<Input required name="concurrency" type="number" min={1} step={1} defaultValue={item.concurrency} /></label>
          {error && <p role="alert" className="text-destructive">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" size="touch" variant="ghost" onClick={close}>取消</Button>
            <Button type="submit" size="touch">保存</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
