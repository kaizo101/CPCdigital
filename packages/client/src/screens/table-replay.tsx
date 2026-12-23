import { createRoot } from 'react-dom/client'
import { HandReplayer } from '../components/HandReplayer'
import type { HandReplay } from '../session/hand-replay'
import type { DisplayCurrency } from '../utils/format'
import { isAndroidRuntime } from '../native-runtime'

export function openReplayWindow(
  replays: readonly HandReplay[],
  startIndex: number,
  currency: DisplayCurrency,
  debugMode: boolean,
): void {
  // Keep archive insertion order: hand numbers restart with every session.
  const allReplays = [...replays]

  if (isAndroidRuntime()) {
    openOverlay(allReplays, startIndex, currency, debugMode)
    return
  }

  try {
    localStorage.setItem('replay-session', JSON.stringify(allReplays))
    localStorage.setItem('replay-start-index', String(startIndex))
    localStorage.setItem('replay-debug', debugMode ? '1' : '0')
  } catch {
    clearReplayBridge()
    openOverlay(allReplays, startIndex, currency, debugMode)
    return
  }

  // Try Electron IPC first
  const api = (window as any).electronAPI
  if (api?.openReplay) {
    const latest = allReplays[startIndex < allReplays.length ? startIndex : allReplays.length - 1]
    api.openReplay(latest.handNumber, latest).catch(() => {
      clearReplayBridge()
      openOverlay(allReplays, startIndex, currency, debugMode)
    })
    return
  }

  // Browser fallback
  const latest = allReplays[startIndex < allReplays.length ? startIndex : allReplays.length - 1]
  const base = window.location.href.split('#')[0]
  const w = window.open(
    `${base}#replay/${latest.handNumber}`,
    `replay-${latest.handNumber}`,
    'width=1100,height=800',
  )
  if (!w) {
    clearReplayBridge()
    openOverlay(allReplays, startIndex, currency, debugMode)
  }
}

function clearReplayBridge(): void {
  try {
    localStorage.removeItem('replay-session')
    localStorage.removeItem('replay-start-index')
    localStorage.removeItem('replay-debug')
  } catch {
    /* Storage may be unavailable; the overlay needs no bridge data. */
  }
}

function openOverlay(
  replays: readonly HandReplay[],
  startIndex: number,
  currency: DisplayCurrency,
  debugMode: boolean,
): void {
  const container = document.createElement('div')
  container.id = 'replay-overlay'
  document.body.appendChild(container)
  const root = createRoot(container)
  const close = () => {
    container.removeEventListener('cpc-request-close', close)
    root.unmount()
    container.remove()
  }
  container.addEventListener('cpc-request-close', close, { once: true })
  root.render(
    <HandReplayer
      replays={[...replays]}
      startIndex={startIndex}
      currency={currency}
      debugMode={debugMode}
      onClose={close}
    />,
  )
}
