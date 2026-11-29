'use client'

import { useRouter } from 'next/navigation'

import { useModelChoiceDialog } from '@/components/forms/ModelChoiceDialog'
import { EMPTY_RESERVATION, ReservationForm } from '@/components/forms/ReservationForm'
import { createReservation } from '@/lib/actions/reservations'
import { getActiveUserId } from '@/lib/auth/session'
import { findModelPrompts } from '@/lib/queries/model-candidates'
import { nextPathAfterSave } from '@/lib/new-model-prompt'
import { categoryHasModel } from '@/lib/shoot-category'

export default function ReservationNewPage() {
  const router = useRouter()
  const { askModelChoices, modelChoiceDialog } = useModelChoiceDialog()

  return (
    <>
      {modelChoiceDialog}
      <ReservationForm
        initial={EMPTY_RESERVATION}
        submitLabel="予約を登録"
        secondary="clear"
        wishlistPicker
        header={
          <header>
            <h1 className="text-2xl font-semibold tracking-tight">予約情報入力</h1>
            <p className="text-muted mt-1 text-sm">
              撮影会の予約受付を押さえるための情報を登録します。登録後は予約スケジュールに
              受付開始が早い順で並びます。
            </p>
          </header>
        }
        onSubmit={async (form) => {
          // ログイン画面が無いので、同期と同じ経路でユーザーIDを取る
          const userId = await getActiveUserId()
          if (!userId) {
            throw new Error(
              'ユーザー情報を取得できませんでした。.env.local の設定を確認し、一度オンラインで開いてください。',
            )
          }
          const modelChoices = categoryHasModel(form.shootCategory)
            ? await askModelChoices(await findModelPrompts(form))
            : {}
          // 同名モデルの選択画面でキャンセルしたら、登録せず入力に戻る
          if (!modelChoices) return
          const { newModelId } = await createReservation(userId, { ...form, modelChoices })
          router.push(nextPathAfterSave(newModelId, '/reservations/schedule'))
        }}
      />
    </>
  )
}
