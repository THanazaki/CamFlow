'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'

import { ModelAccount } from '@/components/ModelAccount'
import { NEW_MODEL_CHOICE, type ModelChoices } from '@/lib/actions/shoots'
import { accountLabel } from '@/lib/model-accounts'
import type { ModelCandidate, ModelPrompt } from '@/lib/queries/model-candidates'

interface Asking {
  prompt: ModelPrompt
  /** 何人目の確認か */
  step: number
  total: number
}

/**
 * 同名のモデルがいるときの選択画面を出すフック。dialog を画面のどこかに描画して使う。
 * どちらの関数も、キャンセルされたら null を返す（呼び出し側は登録を中止する）。
 */
export function useModelChoiceDialog() {
  const [asking, setAsking] = useState<Asking | null>(null)
  const answerRef = useRef<((choice: string | null) => void) | null>(null)

  const ask = useCallback(
    (next: Asking) =>
      new Promise<string | null>((resolve) => {
        answerRef.current = resolve
        setAsking(next)
      }),
    [],
  )
  const answer = useCallback((choice: string | null) => {
    answerRef.current?.(choice)
    answerRef.current = null
    setAsking(null)
  }, [])

  const askModelChoice = useCallback(
    (prompt: ModelPrompt) => ask({ prompt, step: 1, total: 1 }),
    [ask],
  )

  /** モデル名ごとに順に聞く。対象が無ければ空のまま返す */
  const askModelChoices = useCallback(
    async (prompts: ModelPrompt[]): Promise<ModelChoices | null> => {
      const choices: ModelChoices = {}
      for (const [i, prompt] of prompts.entries()) {
        const choice = await ask({ prompt, step: i + 1, total: prompts.length })
        if (choice === null) return null
        choices[prompt.key] = choice
      }
      return choices
    },
    [ask],
  )

  const dialog = asking ? (
    // key で、次の人の確認に移るときに選択を空に戻す
    <ModelChoiceDialog key={`${asking.step}:${asking.prompt.key}`} {...asking} onAnswer={answer} />
  ) : null

  return { askModelChoice, askModelChoices, modelChoiceDialog: dialog }
}

function ModelChoiceDialog({
  prompt,
  step,
  total,
  onAnswer,
}: Asking & { onAnswer: (choice: string | null) => void }) {
  const titleId = useId()
  const groupName = useId()
  // 同名の別人を取り違えないように、編集中の撮影の今のモデル以外は選んでおかない
  const [selected, setSelected] = useState(prompt.candidates.find((c) => c.isCurrent)?.id ?? '')

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onAnswer(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onAnswer])

  const newAffiliation = prompt.eventName || 'フリー'

  return (
    // 選ぶのに内容を見比べるので、外側のクリックでは閉じない
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4 py-6">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="bg-surface border-border flex max-h-full w-full max-w-lg flex-col rounded-lg border shadow-lg"
      >
        <div className="p-5 pb-3">
          <h2 id={titleId} className="text-base font-semibold">
            「{prompt.inputName}」と同名のモデルがいます
          </h2>
          <p className="text-muted mt-1 text-xs">
            {total > 1 && `（${step}/${total}人目）`}
            同じモデルを選ぶか、別人なら新規登録を選んでください。
            {prompt.eventName && `今回の撮影会名: ${prompt.eventName}`}
          </p>
        </div>

        <div role="radiogroup" aria-labelledby={titleId} className="min-h-0 space-y-2 overflow-y-auto px-5">
          {prompt.candidates.map((c) => (
            <Candidate
              key={c.id}
              candidate={c}
              groupName={groupName}
              eventName={prompt.eventName}
              checked={selected === c.id}
              onSelect={() => setSelected(c.id)}
            />
          ))}
          <label className={`${optionClass(selected === NEW_MODEL_CHOICE)} flex cursor-pointer gap-3 p-3`}>
            <input
              type="radio"
              name={groupName}
              checked={selected === NEW_MODEL_CHOICE}
              onChange={() => setSelected(NEW_MODEL_CHOICE)}
              className="mt-0.5"
            />
            <span>
              <span className="block text-sm font-medium">新規モデルとして登録</span>
              <span className="text-muted block text-xs">
                同名の別人として登録します（所属: {newAffiliation}）
              </span>
            </span>
          </label>
        </div>

        <div className="flex justify-end gap-2 p-5 pt-4">
          <button
            type="button"
            onClick={() => onAnswer(null)}
            className="border-border hover:bg-navy-50 rounded-md border px-4 py-1.5 text-sm dark:hover:bg-white/5"
          >
            キャンセル
          </button>
          <button
            type="button"
            disabled={!selected}
            onClick={() => onAnswer(selected)}
            className="bg-navy-900 hover:bg-navy-800 rounded-md px-4 py-1.5 text-sm font-medium text-white disabled:opacity-50"
          >
            決定
          </button>
        </div>
      </div>
    </div>
  )
}

function optionClass(checked: boolean): string {
  return `rounded-md border ${checked ? 'border-navy-600 bg-navy-50 dark:border-navy-200 dark:bg-white/5' : 'border-border'}`
}

function Candidate({
  candidate: c,
  groupName,
  eventName,
  checked,
  onSelect,
}: {
  candidate: ModelCandidate
  groupName: string
  eventName: string
  checked: boolean
  onSelect: () => void
}) {
  const detailId = useId()
  const addsAffiliation = eventName !== '' && !c.matchesEvent

  return (
    <div className={optionClass(checked)}>
      <label className="flex cursor-pointer gap-3 px-3 pt-3 pb-1">
        <input
          type="radio"
          name={groupName}
          checked={checked}
          onChange={onSelect}
          aria-describedby={detailId}
          className="mt-0.5"
        />
        <span className="min-w-0 text-sm font-medium break-words">
          {c.name}
          {c.nameKana && <span className="text-muted ml-1 text-xs font-normal">（{c.nameKana}）</span>}
          {c.isCurrent && <Badge>今のモデル</Badge>}
          {c.matchesEvent && <Badge>撮影会名が所属と一致</Badge>}
        </span>
      </label>
      {/* リンクを押しても選択が変わらないように、詳細は label の外に置く */}
      <div id={detailId} onClick={onSelect} className="cursor-pointer pr-3 pb-3 pl-10">
        <dl className="space-y-0.5 text-xs">
          <Detail term="所属">{c.affiliations.join('、') || 'なし'}</Detail>
          {c.formerNames.length > 0 && <Detail term="別名義">{c.formerNames.join('、')}</Detail>}
          <Detail term="SNS">
            {c.accounts.length === 0 ? (
              '未登録'
            ) : (
              <span className="flex flex-wrap gap-x-3" onClick={(e) => e.stopPropagation()}>
                {c.accounts.map((a, i) => (
                  <ModelAccount
                    key={`${a.service}-${i}`}
                    href={a.value}
                    // URL はリンクの文字だけだと見分けられないので、URL も出す
                    label={
                      /^https?:\/\//.test(a.value)
                        ? `${accountLabel(a.service, true)}: ${a.value.replace(/^https?:\/\/(www\.)?/, '')}`
                        : accountLabel(a.service, true)
                    }
                  />
                ))}
              </span>
            )}
          </Detail>
          <Detail term="直近の撮影">
            {c.lastShoot
              ? `${c.lastShoot.date}${c.lastShoot.eventName ? `（${c.lastShoot.eventName}）` : ''} / 計${c.shootCount}回`
              : '撮影実績なし'}
          </Detail>
          {c.nextShootDate && <Detail term="次の予定">{c.nextShootDate}</Detail>}
          <Detail term="登録日">{c.registeredDate}</Detail>
        </dl>
        {addsAffiliation && (
          <p className="text-muted mt-1 text-xs">選ぶと、所属に「{eventName}」を追加します</p>
        )}
      </div>
    </div>
  )
}

function Badge({ children }: { children: React.ReactNode }) {
  return (
    <span className="bg-navy-900 ml-2 inline-block rounded px-1.5 py-0.5 align-middle text-[10px] font-medium text-white">
      {children}
    </span>
  )
}

function Detail({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-2">
      <dt className="text-muted w-20 shrink-0">{term}</dt>
      <dd className="min-w-0 break-all">{children}</dd>
    </div>
  )
}
