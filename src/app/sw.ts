import { defaultCache } from '@serwist/next/worker'
import type { PrecacheEntry, SerwistGlobalConfig } from 'serwist'
import { Serwist } from 'serwist'

/**
 * Service Worker。
 *
 * 肝は `fallbacks`。データは全て IndexedDB にあるので通信が無くても画面は作れるが、
 * **アプリシェル自体がキャッシュから出せないと cold start（オフラインのまま再起動）で
 * 白画面になる**。navigation のフォールバックを用意して初めて PWA としてオフラインで使える。
 */

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined
  }
}

declare const self: ServiceWorkerGlobalScope

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  precacheOptions: {
    // 詳細・編集の画面は /masters/models/edit?id=… のようにクエリで対象を渡す。
    // 画面自体は同じ HTML（id はクライアントで読む）なので、precache の照合ではクエリを全て無視する。
    // 既定（utm_* と fbclid だけ無視）のままだと、オフラインでこれらの画面が「オフラインです」になる
    ignoreURLParametersMatching: [/.*/],
  },
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: defaultCache,
  fallbacks: {
    entries: [
      {
        url: '/~offline',
        matcher: ({ request }) => request.destination === 'document',
      },
    ],
  },
})

serwist.addEventListeners()

/**
 * Web Push の受信。サーバ（/api/push/dispatch など）が送る JSON `{ title, body, url, tag }` を通知にする。
 * 通知を出さずに終わると、ブラウザによっては購読が失効するので、中身が壊れていても必ず出す
 */
self.addEventListener('push', (event) => {
  let payload: { title?: string; body?: string; url?: string; tag?: string } = {}
  try {
    payload = event.data?.json() ?? {}
  } catch {
    payload = { body: event.data?.text() }
  }
  event.waitUntil(
    self.registration.showNotification(payload.title ?? 'CamFlow', {
      body: payload.body ?? '',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: payload.tag,
      data: { url: payload.url ?? '/' },
    }),
  )
})

/** 通知をタップしたら、開いているアプリの画面を前に出す。無ければ開く */
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = (event.notification.data as { url?: string } | undefined)?.url ?? '/'
  event.waitUntil(
    (async () => {
      // 経路案内など外部の URL は、アプリの画面を差し替えず新しく開く
      if (/^https?:/.test(url)) {
        await self.clients.openWindow(url)
        return
      }
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const existing = windows[0]
      if (existing) {
        await existing.focus()
        if ('navigate' in existing) await existing.navigate(url).catch(() => undefined)
        return
      }
      await self.clients.openWindow(url)
    })(),
  )
})
