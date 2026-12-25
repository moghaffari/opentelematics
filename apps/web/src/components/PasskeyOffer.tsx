import { useEffect, useState } from 'react';
import { Fingerprint } from 'lucide-react';
import { api } from '../api/client';

const dismissedKey = (userId: string) => `opentelematics_passkey_offer_dismissed:${userId}`;

/** Suggests a passkey to a user who has none, until they answer once in this browser. */
export function PasskeyOffer({ userId, onSetUp }: { userId: string; onSetUp: () => void }) {
  const [show, setShow] = useState(false);

  useEffect(() => {
    setShow(false);
    try {
      if (localStorage.getItem(dismissedKey(userId))) return;
    } catch {
      return;
    }
    let cancelled = false;
    api
      .listPasskeys()
      .then(({ passkeys }) => {
        if (!cancelled) setShow(passkeys.length === 0);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [userId]);

  if (!show) return null;

  function answer(setUp: boolean) {
    try {
      localStorage.setItem(dismissedKey(userId), '1');
    } catch {
      // ignore storage errors
    }
    setShow(false);
    if (setUp) onSetUp();
  }

  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3 bg-emerald-500/10 border border-emerald-500/30 rounded-2xl px-4 py-3">
      <div className="flex items-center gap-3 text-sm text-zinc-200">
        <Fingerprint className="w-5 h-5 text-emerald-400 shrink-0" />
        <span>Sign in faster next time: add a passkey and use your face, fingerprint or PIN.</span>
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => answer(true)}
          className="px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-xs cursor-pointer"
        >
          Set up a passkey
        </button>
        <button
          type="button"
          onClick={() => answer(false)}
          className="px-3 py-1.5 rounded-xl border border-zinc-700 text-zinc-300 hover:bg-zinc-800 text-xs cursor-pointer"
        >
          Not now
        </button>
      </div>
    </div>
  );
}
