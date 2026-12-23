/**
 * State form yang diinisialisasi ulang setiap kali `sumber` berubah (mis. data
 * order hasil refetch) — pola React "adjusting state when a prop changes"
 * (https://react.dev/learn/you-might-not-need-an-effect), tanpa useEffect +
 * setState yang memicu render berantai.
 *
 *   const [form, setForm] = useSyncedState(order, () => buatFormDari(order));
 */
import { useState, type Dispatch, type SetStateAction } from "react";

export function useSyncedState<T>(sumber: unknown, init: () => T): [T, Dispatch<SetStateAction<T>>] {
  const [state, setState] = useState<T>(init);
  const [prev, setPrev] = useState<unknown>(sumber);
  if (!Object.is(prev, sumber)) {
    setPrev(sumber);
    setState(init());
  }
  return [state, setState];
}
