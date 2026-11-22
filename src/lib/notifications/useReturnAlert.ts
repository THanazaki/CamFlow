'use client'

import { useEffect } from 'react'

import type { LatLng } from './return-alert'
import { showLocalNotification } from './client'
import { runReturnAlertCheck } from './return-alert-runner'

/** 確認の間隔。画面を開いている間だけ動く */
const CHECK_INTERVAL_MS = 60_000

function getPosition(): Promise<LatLng | null> {
  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) return Promise.resolve(null)
  return new Promise((resolve) =>
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 },
    ),
  )
}

/**
 * 戻り限界アラートの定期確認。サインイン中、画面が見えている間だけ動かす
 * （ブラウザはバックグラウンドの位置情報取得を許さないため）。
 */
export function useReturnAlert(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return
    let running = false
    const check = async () => {
      if (running || document.visibilityState !== 'visible') return
      running = true
      try {
        await runReturnAlertCheck({ nowMs: Date.now(), getPosition, notify: showLocalNotification })
      } catch {
        // 位置情報や通知が使えないだけなので、次の確認でやり直す
      } finally {
        running = false
      }
    }
    void check()
    const timer = setInterval(check, CHECK_INTERVAL_MS)
    document.addEventListener('visibilitychange', check)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [enabled])
}
