import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { AtSign, Check, ChevronRight, CircleX, FileText, Paperclip, RefreshCw, Search, Send, Settings, TriangleAlert, Wrench, Zap } from 'lucide-react'
import { ChatCard, ChatCardBody, ChatCardInset, ChatCardText, ChatCardTitle, cardRowClass } from '@/components/chat/card'
import { Pill } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroupItem } from '@/components/ui/toggle-group'
import { dispatchCriteria, retryOutput, type FrameworkProject } from '@/mock/framework'
import { FrameworkFilters } from './board'
import { BotMark } from './shell'

const chatFilters = [
  { id: 'all', label: '全部消息', icon: null },
  { id: 'T-49', label: 'T-49 阻塞', icon: TriangleAlert },
  { id: 'T-48', label: 'T-48 运行中', icon: Zap },
  { id: 'T-50', label: 'T-50 已合并', icon: Check },
]

export function FrameworkChat({ project, thread, onThread, openPanel }: {
  project: FrameworkProject
  thread: string
  onThread: (thread: string) => void
  openPanel: (panel: 'chat-trace' | 'prompt' | 'environment') => void
}) {
  const activeThread = chatFilters.some(({ id }) => id === thread) ? thread : 'all'
  const [draft, setDraft] = useState('')
  const [attachment, setAttachment] = useState<File>()
  const [messages, setMessages] = useState<{ project: string; text: string; attachment?: string }[]>([])
  const [activity, setActivity] = useState<'testing' | 'retry'>()
  const log = useRef<HTMLDivElement>(null)
  const editor = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const pendingFollow = useRef(false)
  const [follow, setFollow] = useState(true)

  function followNewMessage() {
    if (activeThread !== 'all') onThread('all')
    if (!pendingFollow.current) {
      pendingFollow.current = true
      requestAnimationFrame(() => {
        pendingFollow.current = false
        if (log.current) log.current.scrollTop = log.current.scrollHeight
      })
    }
  }

  function sendMessage(event: FormEvent) {
    event.preventDefault()
    const text = draft.trim()
    if (!text && !attachment) return
    setMessages((current) => [...current, { project: project.id, text, attachment: attachment?.name }])
    setDraft('')
    setAttachment(undefined)
    followNewMessage()
    editor.current?.focus()
  }

  function mention(bot: string) {
    setDraft((current) => current ? `@${bot} ${current}` : `@${bot} `)
    editor.current?.focus()
  }

  function queue(next: 'testing' | 'retry') {
    setActivity(next)
    followNewMessage()
  }

  return (
    <>
      <div className="framework-toolbar framework-chat-toolbar">
        <FrameworkFilters label="按任务筛选群聊消息" value={activeThread} onChange={onThread}>
          {chatFilters.map(({ id, label, icon: Icon }) => <ToggleGroupItem key={id} value={id} data-filter={id}>{Icon && <Icon data-icon="inline-start" />} {label}</ToggleGroupItem>)}
        </FrameworkFilters>
      </div>
      <div className="framework-chat-log" role="log" aria-label="群聊消息" ref={log} onScroll={(event) => {
        const element = event.currentTarget
        setFollow(element.scrollHeight - element.clientHeight - element.scrollTop < 24)
      }}>
        {project.id === 'research' && (activeThread === 'all' || activeThread === 'T-49') && <>
          <ChatMessage role="pm" name="PM Bot | 项目管理智能体" time="8 分钟前">
            <ChatCard className="framework-dispatch">
              <ChatCardText>
                <div className="framework-chat-card-heading">
                  <ChatCardTitle><span className="framework-task-id">#T-49</span> 添加跳过设计逻辑</ChatCardTitle>
                  <Pill tone="destructive"><CircleX aria-hidden /> 未通过（测试异常）</Pill>
                </div>
                <ChatCardBody className="framework-chat-body"><strong className="framework-mention">@Codex Bot</strong> 任务重试（第 2 次打回）。已将上一次的失败报告带回。开发未完成，<code>codex: exit status 1</code>。请分析冲突文件并修复 <code>internal/api/queue_test.go</code> 中的测试用例</ChatCardBody>
              </ChatCardText>
              <ChatCardInset>
                <details className="framework-disclosure">
                  <summary className={cardRowClass}>
                    <FileText aria-hidden />
                    <span><strong>派工说明 · 验收标准 {dispatchCriteria.length} 条 (T-49)</strong><small>T-20 · 高优先级</small></span>
                    <ChevronRight aria-hidden />
                  </summary>
                  <ol>{dispatchCriteria.map((item, index) => <li key={item}><span>{index + 1}.</span>{item}</li>)}</ol>
                </details>
              </ChatCardInset>
            </ChatCard>
          </ChatMessage>
          <div className="framework-chat-event"><span><BotMark role="pm" /> PM Bot → Codex Bot · 任务派发与环境初始化</span></div>
          <ChatMessage role="dev" name="Codex Bot | 开发智能体" time="5 分钟前" badge={<Pill tone="info">Development</Pill>}>
            <ChatCard className="framework-development">
              <ChatCardText>
                <div className="framework-chat-card-heading">
                  <ChatCardTitle>正在处理 T-49 第 2 次重试修复 (Retry #2/3)</ChatCardTitle>
                  <Pill tone="warning"><TriangleAlert aria-hidden /> 单元测试失败 (Exit status 1)</Pill>
                </div>
                <pre className="framework-code"><code>{retryOutput}</code></pre>
                <ChatCardBody className="framework-chat-body">检测到 <code>internal/api/queue_test.go</code> 与 <code>dev</code> 分支最新代码冲突。正在重新生成跳过条件断言代码，尝试第 3 次修复补丁</ChatCardBody>
                <div className="framework-chat-card-actions">
                  <Button variant="outline" onClick={() => openPanel('chat-trace')}><Search data-icon="inline-start" /> 查看 Trace 日志</Button>
                  <Button variant="outline" onClick={() => openPanel('prompt')}><Wrench data-icon="inline-start" /> 调整 Prompt</Button>
                  <Button variant="outline" onClick={() => openPanel('environment')}><Settings data-icon="inline-start" /> 环境配置</Button>
                </div>
              </ChatCardText>
            </ChatCard>
          </ChatMessage>
          <ChatMessage role="qa" name="QA Bot | 验收智能体" time="2 分钟前" badge={<Pill tone="success">Testing</Pill>}>
            <ChatCard className="framework-qa">
              <ChatCardText className="framework-qa-text"><p><TriangleAlert aria-hidden /> 针对 T-49 的自动化验证发现测试覆盖率下降 4.2%，且 <code>queue_test.go</code> 第 42 行断言失败。已拦截合并，等待 Codex Bot 重试</p></ChatCardText>
            </ChatCard>
          </ChatMessage>
        </>}
        {project.id === 'research' && activeThread === 'T-48' && <ChatMessage role="dev" name="Codex Bot | 开发智能体" time="1 分钟前"><ChatCard><ChatCardText><ChatCardTitle>T-48 · 任务卡片与详情显示标签并筛选</ChatCardTitle><p>第 2 次运行，已完成 75%，正在验证任务标签筛选</p></ChatCardText></ChatCard></ChatMessage>}
        {project.id === 'research' && activeThread === 'T-50' && <ChatMessage role="qa" name="QA Bot | 验收智能体" time="8 分钟前"><ChatCard><ChatCardText><ChatCardTitle>T-50 · 写入任务规则模板</ChatCardTitle><p>6 条验收检查已通过，变更已合并</p></ChatCardText></ChatCard></ChatMessage>}
        {project.id !== 'research' && !messages.some((message) => message.project === project.id) && <p className="framework-chat-empty">暂无群聊消息</p>}
        {activeThread === 'all' && messages.filter((message) => message.project === project.id).map((message, index) => <ChatMessage key={index} name="Alex" time="刚刚"><ChatCard><ChatCardText><p className="framework-outgoing">{message.text}</p>{message.attachment && <p><Paperclip className="inline size-4" aria-hidden /> {message.attachment}</p>}</ChatCardText></ChatCard></ChatMessage>)}
        {project.id === 'research' && activeThread === 'all' && activity && <ChatMessage role={activity === 'testing' ? 'qa' : 'dev'} name={activity === 'testing' ? 'QA Bot | 验收智能体' : 'Codex Bot | 开发智能体'} time="刚刚"><ChatCard><ChatCardText><p>{activity === 'testing' ? '已将 T-49 加入测试队列' : 'T-49 第 3 次重试已排队'}</p></ChatCardText></ChatCard></ChatMessage>}
      </div>
      <div className="framework-compose-area">
        {!follow && <Button variant="outline" className="framework-jump" onClick={followNewMessage}>回到底部</Button>}
        <form className="framework-compose" onSubmit={sendMessage}>
          <label htmlFor="framework-compose-input" className={draft ? 'sr-only' : 'framework-compose-label'}>说点什么，或直接指派任务 <span>(@PM Bot / @Codex Bot)…</span></label>
          <Textarea id="framework-compose-input" ref={editor} rows={1} value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              event.currentTarget.form?.requestSubmit()
            }
          }} />
          {attachment && <div className="framework-attachment"><Paperclip aria-hidden /> <span>{attachment.name}</span><Button type="button" variant="ghost" size="icon" aria-label="移除附件" onClick={() => setAttachment(undefined)}><CircleX /></Button></div>}
          <div className="framework-compose-footer">
            <div className="framework-shortcuts" aria-label="消息快捷操作">
              <input ref={fileInput} type="file" aria-label="选择附件" hidden onChange={(event) => {
                setAttachment(event.target.files?.[0])
                event.target.value = ''
              }} />
              <Button type="button" variant="outline" onClick={() => fileInput.current?.click()}><Paperclip data-icon="inline-start" /> 添加附件</Button>
              <Button type="button" variant="outline" onClick={() => mention('PM Bot')}><AtSign data-icon="inline-start" /> 指派 PM Bot <span className="framework-shortcut-note">(默认)</span></Button>
              <Button type="button" variant="outline" onClick={() => mention('Codex Bot')}><AtSign data-icon="inline-start" /> 指派 Codex Bot</Button>
              {project.id === 'research' && <>
                <Button type="button" variant="outline" onClick={() => queue('testing')}><Zap data-icon="inline-start" /> 触发测试</Button>
                <Button type="button" variant="outline" onClick={() => queue('retry')}><RefreshCw data-icon="inline-start" /> 重新运行 T-49</Button>
              </>}
            </div>
            <Button className="framework-send" type="submit" size="icon" disabled={!draft.trim() && !attachment} aria-label="发送消息"><Send /></Button>
          </div>
        </form>
      </div>
    </>
  )
}

function ChatMessage({ role, name, time, badge, children }: { role?: 'pm' | 'dev' | 'qa'; name: string; time: string; badge?: ReactNode; children: ReactNode }) {
  return (
    <article className="framework-message">
      {role ? <BotMark role={role} /> : <span className="framework-self-mark" aria-hidden>AL</span>}
      <div className="framework-message-content">
        <header><strong>{name}</strong>{badge}<time>{time}</time></header>
        {children}
      </div>
    </article>
  )
}
