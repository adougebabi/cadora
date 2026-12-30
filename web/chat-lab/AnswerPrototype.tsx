import { useState } from 'react'
import { PlanAnswerFlow } from '../src/components/plan/answer-flow'
import { fromDraft, type PlanQuestionItem } from '../src/components/plan/answer-drafts'
import { ChatCard, ChatCardTitle } from '../src/components/chat/card'

const questions: PlanQuestionItem[] = [
  {
    question: '来源删除后，已有摘录如何处理？',
    options: [{ label: '保留摘录，标记来源已删除', recommended: true }, { label: '同时删除摘录' }],
  },
  { question: '还有哪些排序或展示要求？' },
]

// Example for reviewing a feature before it has a route or a backing API.
export default function AnswerPrototype() {
  const [drafts, save] = useState(() => questions.map(() => ({ choice: '', note: '' })))
  const [submitted, submit] = useState(false)
  return (
    <main data-chat-layout="pm" style={{ padding: 'clamp(16px, 6vw, 76px) 16px' }}>
      <div className="quote-log" style={{ maxWidth: 510, margin: 'auto' }}>
        <ChatCard>
          <ChatCardTitle>摘录归档规则</ChatCardTitle>
          {submitted ? (
            <section role="status">
              <p className="text-muted-foreground">回复方案师 · 仅本地模拟</p>
              <ol className="list-decimal ps-5">
                {drafts.map((d, i) => (
                  <li key={i}>{fromDraft(d) || '未回答'}</li>
                ))}
              </ol>
            </section>
          ) : (
            <PlanAnswerFlow
              fromChat
              questions={questions}
              drafts={drafts}
              quote={{ author: '方案师', text: '摘录归档规则 · 2 个问题' }}
              onChangeDraft={(index, patch) =>
                save((prev) => prev.map((d, i) => (i === index ? { ...d, ...patch } : d)))
              }
              onSend={() => submit(true)}
              sendLabel="模拟发送"
            />
          )}
        </ChatCard>
      </div>
    </main>
  )
}
