import { NextResponse } from 'next/server'

import { missingPushConfig, serviceClient, userIdFromRequest } from '@/lib/notifications/server'

/**
 * Web Push の購読の登録（POST）と解除（DELETE）。
 * 端末ごとの購読をサーバに持たせるための API。サインイン中のユーザーのアクセストークンで本人を確かめる。
 */

interface SubscribeBody {
  subscription?: { endpoint?: string; keys?: { p256dh?: string; auth?: string } }
  userAgent?: string
}

const bad = (message: string, status = 400) => NextResponse.json({ error: message }, { status })

async function authorize(request: Request) {
  const missing = missingPushConfig()
  if (missing.length > 0) {
    // 足りない環境変数の名前だけを返す（値は返さない）
    return {
      error: NextResponse.json(
        { error: `プッシュ通知がサーバで設定されていません（不足: ${missing.join(', ')}）`, missing },
        { status: 503 },
      ),
    }
  }
  const userId = await userIdFromRequest(request)
  if (!userId) return { error: bad('サインインが必要です', 401) }
  return { userId }
}

export async function POST(request: Request) {
  const auth = await authorize(request)
  if ('error' in auth) return auth.error

  let body: SubscribeBody
  try {
    body = (await request.json()) as SubscribeBody
  } catch {
    return bad('リクエストの形式が不正です')
  }
  const sub = body.subscription
  if (!sub?.endpoint || !sub.keys?.p256dh || !sub.keys.auth) return bad('購読の内容が不正です')

  // 同じ端末を別のユーザーで使い始めたときは、購読を今のユーザーに付け替える（endpoint が一意）
  const { error } = await serviceClient()
    .from('push_subscriptions')
    .upsert(
      {
        user_id: auth.userId,
        endpoint: sub.endpoint,
        p256dh: sub.keys.p256dh,
        auth: sub.keys.auth,
        user_agent: body.userAgent?.slice(0, 300) ?? null,
      },
      { onConflict: 'endpoint' },
    )
  if (error) return bad('購読を保存できませんでした', 500)
  return NextResponse.json({ ok: true })
}

export async function DELETE(request: Request) {
  const auth = await authorize(request)
  if ('error' in auth) return auth.error

  let body: { endpoint?: string }
  try {
    body = (await request.json()) as { endpoint?: string }
  } catch {
    return bad('リクエストの形式が不正です')
  }
  if (!body.endpoint) return bad('endpoint が必要です')

  // 本人の購読だけを消す
  const { error } = await serviceClient()
    .from('push_subscriptions')
    .delete()
    .eq('user_id', auth.userId)
    .eq('endpoint', body.endpoint)
  if (error) return bad('購読を解除できませんでした', 500)
  return NextResponse.json({ ok: true })
}
