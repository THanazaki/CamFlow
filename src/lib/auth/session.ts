import { clearLocalData, getMeta, setMeta } from '@/lib/db'
import { getSupabase, isSupabaseConfigured } from '@/lib/supabase/client'
import { DEMO_ACCOUNT_USER_ID, isLocalAccountId, localAccountName } from '@/lib/auth/test-account'

/**
 * 認証の唯一の境界。アプリ内で `supabase.auth` を直接触るのはこのファイルだけ。
 *
 * サインイン・サインアップは `/api/auth` を経由する。reCAPTCHA の秘密鍵は
 * サーバにしか置けないため（詳細は src/app/api/auth/route.ts）。
 *
 * RLS は有効なまま維持する。外すと本番に戻し忘れたとき全データが公開される。
 */

/** 端末に覚えさせたユーザーID。オフライン時の書き込みに使う */
const USER_ID_KEY = 'auth:userId'

export interface AuthUser {
  id: string
  email: string | null
}

export type AuthStatus = 'loading' | 'authenticated' | 'anonymous'

export interface AuthState {
  status: AuthStatus
  user: AuthUser | null
  /** オンラインで検証できず、端末に残したIDで動いている */
  offlineFallback: boolean
}

let state: AuthState = { status: 'loading', user: null, offlineFallback: false }
const listeners = new Set<(s: AuthState) => void>()
let initialized = false

function emit(next: Partial<AuthState>): void {
  state = { ...state, ...next }
  for (const l of listeners) l(state)
}

export function getAuthState(): AuthState {
  return state
}

export function subscribeAuth(listener: (s: AuthState) => void): () => void {
  listeners.add(listener)
  listener(state)
  return () => listeners.delete(listener)
}

/**
 * 別のユーザーでサインインしたら手元のデータを捨てる。
 *
 * RLS が守るのはサーバだけで、IndexedDB の中身はブラウザを使う誰でも読める。
 * 消さないと前のユーザーの撮影履歴が次のユーザーに見えてしまう。
 */
async function switchUser(userId: string): Promise<void> {
  const remembered = await getMeta<string>(USER_ID_KEY)
  if (remembered && remembered !== userId) {
    await clearLocalData()
  }
  await setMeta(USER_ID_KEY, userId)
}

/** アプリ起動時に一度だけ呼ぶ。既存セッションを復元する */
export async function initAuth(): Promise<AuthState> {
  if (initialized) return state
  initialized = true

  if (isSupabaseConfigured()) {
    const supabase = getSupabase()

    // セッションが切れた / 他タブでサインアウトした場合に追従する
    supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') {
        emit({ status: 'anonymous', user: null, offlineFallback: false })
        return
      }
      if (session?.user) {
        void switchUser(session.user.id)
        emit({
          status: 'authenticated',
          user: { id: session.user.id, email: session.user.email ?? null },
          offlineFallback: false,
        })
      }
    })

    try {
      const { data } = await supabase.auth.getSession()
      if (data.session?.user) {
        await switchUser(data.session.user.id)
        emit({
          status: 'authenticated',
          user: { id: data.session.user.id, email: data.session.user.email ?? null },
          offlineFallback: false,
        })
        return state
      }
    } catch {
      // ネットワークが無いだけかもしれないので、下のフォールバックに進む
    }
  }

  // セッションを確認できない場合（オフライン、またはセッション切れ）は、
  // 前回サインインしたIDで続ける。これが無いと「完全オフライン」と言いながら
  // 電波が無いと何も読み書きできない。
  //
  // 認証の迂回には使えない: サーバのデータは RLS で守られており、
  // 有効なトークンが無ければ同期できない。ここで見えるのは、その端末に
  // すでに入っている（devtools で誰でも読める）ローカルデータだけ。
  const remembered = await getMeta<string>(USER_ID_KEY)
  if (remembered) {
    // デモアカウントは、サンプルデータが入っていなければここでも入れる。
    // サインインの時点で入れ損ねた場合（古い画面のままサインインした、投入の途中で閉じた等）に、
    // 開き直すだけで直るように
    await prepareDemoData(remembered)
    emit({
      status: 'authenticated',
      user: { id: remembered, email: null },
      offlineFallback: true,
    })
    return state
  }

  emit({ status: 'anonymous', user: null, offlineFallback: false })
  return state
}

/** サインイン / サインアップの結果をセッションに反映する */
export async function applySession(accessToken: string, refreshToken: string): Promise<void> {
  const supabase = getSupabase()
  const { data, error } = await supabase.auth.setSession({
    access_token: accessToken,
    refresh_token: refreshToken,
  })
  if (error) throw new Error(error.message)
  if (!data.session?.user) throw new Error('セッションを復元できませんでした')

  await switchUser(data.session.user.id)
  emit({
    status: 'authenticated',
    user: { id: data.session.user.id, email: data.session.user.email ?? null },
    offlineFallback: false,
  })
}

/**
 * Supabase を通さないローカルだけのセッション（開発用テストアカウント）。
 *
 * Supabase のユーザーではないので**同期はされない**。
 * サーバに送ろうとしても RLS で弾かれるため、データはこの端末に残るだけ。
 */
/** デモアカウントなら、サンプルデータが入っていなければ入れる。それ以外のユーザーでは何もしない */
export async function prepareDemoData(userId: string): Promise<void> {
  if (userId !== DEMO_ACCOUNT_USER_ID) return
  // サンプルデータの生成はデモアカウントでしか使わないので、必要になってから読み込む
  const { seedDemoDataIfNeeded } = await import('@/lib/demo/seed')
  await seedDemoDataIfNeeded(userId)
}

export async function applyLocalSession(
  userId: string,
  email: string,
  /** ユーザーを切り替えた後、アプリを出す前に行う準備（デモアカウントのサンプルデータ投入） */
  prepare?: () => Promise<void>,
): Promise<void> {
  await switchUser(userId)
  await prepare?.()
  emit({ status: 'authenticated', user: { id: userId, email }, offlineFallback: true })
}

/**
 * サインアウト。
 * 手元のデータも消す。同じ端末を別の人が使う可能性があるため。
 */
export async function signOut(): Promise<void> {
  if (isSupabaseConfigured()) {
    try {
      await getSupabase().auth.signOut()
    } catch {
      // オフラインでもローカルは落とす
    }
  }
  await clearLocalData()
  await setMeta(USER_ID_KEY, null)
  emit({ status: 'anonymous', user: null, offlineFallback: false })
}

/**
 * サーバの API（/api/push/*）を呼ぶためのアクセストークン。
 * Supabase のセッションが無い（テスト・デモアカウント、オフラインで復元した状態）なら null
 */
export async function getAccessToken(): Promise<string | null> {
  if (!isSupabaseConfigured() || isLocalAccountId(state.user?.id)) return null
  try {
    const { data } = await getSupabase().auth.getSession()
    return data.session?.access_token ?? null
  } catch {
    return null
  }
}

/** パスワードの最小文字数（新規登録と同じ） */
export const MIN_PASSWORD_LENGTH = 8

/**
 * 今サインインしているアカウントのパスワードを確かめる（再ログイン）。
 * セッションは作り直さない（データも消さない）。合っていれば何も返さず、違えば例外を投げる。
 * /api/auth のサインインと同じ検証を使うので、テスト・デモアカウントも同じ手順で確かめられる。
 */
export async function reauthenticate(password: string): Promise<void> {
  if (!password) throw new Error('パスワードを入力してください')
  const user = state.user
  if (!user) throw new Error('サインインしていません')
  // オフラインで復元したセッションはメールアドレスを持たない。端末の中だけのアカウントは名前から引ける
  const email = user.email ?? localAccountName(user.id)
  if (!email) {
    throw new Error('メールアドレスを確認できません。オンラインで開き直してから、もう一度お試しください')
  }

  let res: Response
  try {
    res = await fetch('/api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'signin', email, password }),
    })
  } catch {
    throw new Error('通信できないため確認できません。通信状態を確認してください')
  }
  const json = (await res.json().catch(() => ({}))) as { error?: string }
  if (!res.ok) throw new Error(json.error ?? 'パスワードを確認できませんでした')
}

/**
 * パスワードを変更する。現在のパスワードを確かめてから変更する。
 * テスト・デモアカウントは Supabase のユーザーではないので変更できない。
 */
export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  if (!state.user) throw new Error('サインインしていません')
  if (isLocalAccountId(state.user.id)) {
    throw new Error('テスト・デモアカウントのパスワードは変更できません')
  }
  if (newPassword.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`新しいパスワードは${MIN_PASSWORD_LENGTH}文字以上にしてください`)
  }
  if (newPassword === currentPassword) {
    throw new Error('新しいパスワードが現在のパスワードと同じです')
  }
  await reauthenticate(currentPassword)

  const { error } = await getSupabase().auth.updateUser({ password: newPassword })
  if (error) {
    const m = error.message.toLowerCase()
    if (m.includes('same') && m.includes('password')) {
      throw new Error('新しいパスワードが現在のパスワードと同じです')
    }
    if (m.includes('password should be at least')) {
      throw new Error('パスワードが短すぎます')
    }
    throw new Error(error.message)
  }
}

/**
 * 書き込み・同期に使うユーザーID。
 * 未サインインなら null（その場合は何も書けない）。
 */
export async function getActiveUserId(): Promise<string | null> {
  if (state.status === 'loading') await initAuth()
  if (state.user) return state.user.id
  return (await getMeta<string>(USER_ID_KEY)) ?? null
}

/** テスト用 */
export function resetAuthForTest(): void {
  state = { status: 'loading', user: null, offlineFallback: false }
  listeners.clear()
  initialized = false
}
