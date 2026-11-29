/**
 * 撮影への紐づけ（slot_models / shoot_history_models）の「当時の名義」。
 * model_name には登録・確定のときに入力した名前を持たせ、撮影の表示にはこれを使う
 * （モデルマスタを改名しても変わらない）。名義を持たない古い行は、モデルの今の名前を使う。
 */
export function linkModelName(link: { model_name?: string | null }, model: { name: string }): string {
  return link.model_name || model.name
}
