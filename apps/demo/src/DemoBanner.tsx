import { RotateCcw } from 'lucide-react';

export function DemoBanner() {
  return (
    <div className="no-print bg-cyan-950 border-b border-cyan-500/30 text-cyan-100 text-xs px-4 py-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
      <span>
        <strong className="font-semibold">Demo with simulated cars.</strong> It runs only in this
        browser tab, and your changes are gone when you reload.
      </span>
      <span className="inline-flex items-center gap-4">
        <button
          type="button"
          onClick={() => {
            // Drops a share link from the address too, so the reset opens the dashboard
            window.history.replaceState(null, '', window.location.pathname);
            window.location.reload();
          }}
          className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-white cursor-pointer"
        >
          <RotateCcw className="w-3 h-3" />
          Reset demo
        </button>
        <a
          href="https://github.com/moghaffari/opentelematics"
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-2 hover:text-white"
        >
          Get the code
        </a>
      </span>
    </div>
  );
}
