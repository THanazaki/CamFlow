import { getAccessToken } from '@/lib/auth/session'

/**
 * ブラウザ側の通知まわり（許可・購読・テスト通知）。クライアントコンポーネントからだけ使う。
 */

export type PushSupport =
  | { ok: true }
  | { ok: false; reason: 'unsupported' | 'ios-not-installed' }

/** 端末が Web Push を使えるか。iPhone / iPad は「ホーム画面に追加」した PWA でだけ使える */
export function pushSupport(): PushSupport {
  if (typeof window === 'undefined') return { ok: false, reason: 'unsupported' }
  const ua = navigator.userAgent
  const isIos = /iPad|iPhone|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1)
  const standalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  if (isIos && !standalone) return { ok: false, reason: 'ios-not-installed' }
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return { ok: false, reason: 'unsupported' }
  }
  return { ok: true }
}

export type PermissionState = 'granted' | 'denied' | 'default' | 'unsupported'

/** 端末の通知の許可状態 */
export function notificationPermission(): PermissionState {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported'
  return Notification.permission
}

/** VAPID 公開鍵（base64url）を購読に渡す形にする */
function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
  const raw = atob(padded.replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null
  // dev では Service Worker が無効で、ready がいつまでも解決しない。待ちすぎないようにする
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000)),
  ])
}

/** この端末で購読中か */
export async function isSubscribed(): Promise<boolean> {
  const reg = await registration()
  return Boolean(await reg?.pushManager.getSubscription())
}

async function callApi(method: 'POST' | 'DELETE', path: string, body?: unknown): Promise<Response> {
  const token = await getAccessToken()
  if (!token) throw new Error('この端末ではサーバへのプッシュ通知は使えません（Supabase にサインインしたアカウントのみ）')
  return fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

/**
 * 通知を有効にする: 許可を求め、Web Push を購読し、購読をサーバに登録する。
 * 失敗したら理由を日本語で例外にする。
 */
export async function enablePush(): Promise<'server' | 'local'> {
  const support = pushSupport()
  if (!support.ok) throw new Error(supportMessage(support.reason))

  // テスト・デモアカウントなど、サーバに登録できないアカウントは、許可だけ取って端末の通知だけ使う
  if (!(await getAccessToken())) {
    const permission = await Notification.requestPermission()
    if (permission !== 'granted') {
      throw new Error('通知が許可されませんでした。端末（ブラウザ）の設定で通知を許可してください')
    }
    return 'local'
  }

  const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
  if (!key) throw new Error('プッシュ通知の鍵（NEXT_PUBLIC_VAPID_PUBLIC_KEY）が設定されていません')

  const permission = await Notification.requestPermission()
  if (permission !== 'granted') {
    throw new Error('通知が許可されませんでした。端末（ブラウザ）の設定で通知を許可してください')
  }

  const reg = await registration()
  if (!reg) throw new Error('Service Worker を利用できません。本番ビルド（npm run build && npm start）で開いてください')

  const subscription =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key) }))

  const res = await callApi('POST', '/api/push/subscribe', {
    subscription: subscription.toJSON(),
    userAgent: navigator.userAgent,
  })
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(json.error ?? '購読をサーバに登録できませんでした')
  }
  return 'server'
}

/** この端末の購読を解除する（サーバの購読も消す） */
export async function disablePush(): Promise<void> {
  const reg = await registration()
  const subscription = await reg?.pushManager.getSubscription()
  if (!subscription) return
  const endpoint = subscription.endpoint
  await subscription.unsubscribe()
  try {
    await callApi('DELETE', '/api/push/subscribe', { endpoint })
  } catch {
    // オフラインなどでサーバの購読を消せなくても、失効すれば次の送信で自動的に消える
  }
}

/** この端末にだけ通知を出す（サーバを通さない）。Service Worker 経由で、本物の通知と同じ見た目 */
export async function showLocalNotification(title: string, body: string, url = '/'): Promise<boolean> {
  if (notificationPermission() !== 'granted') return false
  const reg = await registration()
  if (reg) {
    await reg.showNotification(title, {
      body,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: 'camflow-local',
      data: { url },
    })
    return true
  }
  new Notification(title, { body, icon: '/icon-192.png' })
  return true
}

export interface TestResult {
  /** サーバから届けたか。false なら端末だけで出した */
  viaServer: boolean
  message: string
}

/**
 * テスト通知。購読済みならサーバから実際に Web Push を送る（本番と同じ経路の確認）。
 * サーバが使えない場合は、この端末だけで通知を出して許可状態を確かめる。
 */
export async function sendTestNotification(): Promise<TestResult> {
  if (notificationPermission() !== 'granted') {
    throw new Error('通知が許可されていません。先に通知を有効にしてください')
  }
  if (await isSubscribed()) {
    try {
      const res = await callApi('POST', '/api/push/test')
      const json = (await res.json().catch(() => ({}))) as { sent?: number; error?: string }
      if (res.ok && (json.sent ?? 0) > 0) {
        return { viaServer: true, message: 'サーバからテスト通知を送りました。数秒以内に届きます' }
      }
    } catch {
      // サーバに届かないときは、端末だけの通知に切り替える
    }
  }
  const shown = await showLocalNotification('CamFlow', 'テスト通知です（この端末だけで表示しています）', '/settings/notifications')
  if (!shown) throw new Error('通知を表示できませんでした')
  return { viaServer: false, message: 'この端末だけでテスト通知を出しました（サーバからの配信は確認できていません）' }
}

export function supportMessage(reason: 'unsupported' | 'ios-not-installed'): string {
  return reason === 'ios-not-installed'
    ? 'iPhone / iPad では、Safari の共有メニューから「ホーム画面に追加」してから、追加したアプリを開いて設定してください'
    : 'このブラウザはプッシュ通知に対応していません'
}
