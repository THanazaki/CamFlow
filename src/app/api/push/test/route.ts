import { NextResponse } from 'next/server'

import { missingPushConfig, sendToUser, serviceClient, userIdFromRequest } from '@/lib/notifications/server'

/** テスト通知。サインイン中のユーザーの、購読済みの全端末にサーバから Web Push を送る */
export async function POST(request: Request) {
  const missing = missingPushConfig()
  if (missing.length > 0) {
    return NextResponse.json({ error: 'プッシュ通知がサーバで設定されていません', missing }, { status: 503 })
  }
  const userId = await userIdFromRequest(request)
  if (!userId) return NextResponse.json({ error: 'サインインが必要です' }, { status: 401 })

  const result = await sendToUser(serviceClient(), userId, {
    title: 'CamFlow',
    body: 'テスト通知です。このまま通知が届いていれば設定は完了です。',
    url: '/settings/notifications',
    tag: 'camflow-test',
  })
  return NextResponse.json(result)
}
