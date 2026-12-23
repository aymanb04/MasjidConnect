import { RefreshCw, WifiOff } from 'lucide-react'
import { classifyLoadError } from '@/lib/loadError'

/**
 * The shape of a page while its data loads, instead of a lone spinner: a
 * title, a few stat tiles and a list. It appears after a short delay, so a
 * fast load never flashes it, and shimmers only when the device allows motion.
 * `withHeader={false}` where the page already shows its own title.
 */
export function PageLoader({ withHeader = true }: { withHeader?: boolean }) {
  return (
    <div role="status" aria-live="polite" className="page-skeleton">
      <span className="sr-only">Laden…</span>
      {withHeader && (
        <div className="mb-6 space-y-2.5" aria-hidden>
          <div className="sk h-7 w-48" />
          <div className="sk h-4 w-72 max-w-full" />
        </div>
      )}
      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3" aria-hidden>
        {[0, 1, 2].map(i => (
          <div key={i} className="card flex items-center gap-4 p-5">
            <div className="sk h-11 w-11 flex-shrink-0" />
            <div className="flex-1 space-y-2"><div className="sk h-5 w-12" /><div className="sk h-3.5 w-28" /></div>
          </div>
        ))}
      </div>
      <div className="card divide-y divide-border" aria-hidden>
        {[0, 1, 2, 3, 4].map(i => (
          <div key={i} className="flex items-center gap-4 p-4">
            <div className="sk h-9 w-9 flex-shrink-0" />
            <div className="flex-1 space-y-2">
              <div className="sk h-4" style={{ width: `${[58, 42, 66, 50, 38][i]}%` }} />
              <div className="sk h-3 w-24" />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

export function EmptyState({ icon, title, subtitle }: { icon: React.ReactNode; title: string; subtitle?: string }) {
  return (
    <div className="card p-12 text-center">
      <div className="flex justify-center mb-3 text-gray-300">{icon}</div>
      <p className="text-gray-500 font-medium">{title}</p>
      {subtitle && <p className="text-gray-400 text-sm mt-1">{subtitle}</p>}
    </div>
  )
}

// Shown in place of page content when a data load fails. supabase-js errors
// don't throw, so the app/error.tsx boundary never catches them — pages track
// an error state and render this instead of an empty page. `error` is passed
// straight through classifyLoadError; `onRetry` re-runs the page's loader.
export function LoadError({ error, onRetry, retrying }: { error: unknown; onRetry: () => void; retrying?: boolean }) {
  const { title, message } = classifyLoadError(error) ?? {
    title: 'Kon niet laden',
    message: 'De gegevens konden niet geladen worden. Probeer het opnieuw.',
  }
  return (
    <div className="card p-12 text-center">
      <div className="flex justify-center mb-3 text-gray-300"><WifiOff size={40} /></div>
      <p className="text-gray-700 font-medium">{title}</p>
      <p className="text-gray-400 text-sm mt-1">{message}</p>
      <button
        onClick={onRetry}
        disabled={retrying}
        className="btn-secondary mx-auto mt-5 h-10 justify-center px-5 disabled:opacity-60"
      >
        <RefreshCw size={15} className={retrying ? 'animate-spin' : ''} />
        Opnieuw proberen
      </button>
    </div>
  )
}
