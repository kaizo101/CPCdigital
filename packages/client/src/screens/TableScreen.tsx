import { Fragment, useEffect, useState } from 'react'
import type { Card, HandResult, Player, PlayerAction, PublicGameState, TableOptions } from '@cpc/shared'
import { SessionStats } from '../components/SessionStats'
import { HandResultOverlay } from '../components/HandResultOverlay'
import { SessionExportDialog, actionButtonStyle } from '../components/SessionExportDialog'
import { TableStyles } from './TableStyles'
import { openReplayWindow } from './table-replay'
import { PortraitGuard } from '../components/PortraitGuard'
import { PokerTable, TablePot, CommunityCards, BetStack, TablePositionButtons } from '../components/PokerTable'
import { PlayerSeat } from '../components/PlayerSeat'
import { ActionButtons } from '../components/ActionButtons'
import { calculateChipUnit, type DisplayCurrency } from '../utils/format'
import { getTableButtonAssignments, rotatePlayersForTable } from '../utils/positions'
import type { PlayerActionLabel } from '../action-display'
import type { BotDebugDecision } from '../bot-debug'
import { BotDebugInspector } from '../components/BotDebugInspector'
import type { HandReplay } from '../session/hand-replay'
import { APP_VERSION } from '../app-version'
import { useResponsiveLayout } from '../utils/responsive-layout'
import { getAppRuntime } from '../native-runtime'
import type { LegalNoticeKind } from '../components/LegalNotice'

export function TableScreen({
  gameState,
  myCards,
  lastResults,
  isMyTurn,
  playerAvatarKeys,
  playerActionLabels,
  showdownCards,
  botDebugDecisions,
  pendingRebuyPlayerIds,
  raiseAmount,
  setRaiseAmount,
  onAction,
  onBack,
  options,
  currency,
  onRebuy,
  onExportDebugRecord,
  debugExporting,
  handReplays,
  archivedHandReplays,
  sessionStats,
  playerNames,
  debugMode,
  setDebugMode,
  onExportSessionLog,
  onOpenLegalNotice,
}: {
  gameState: Readonly<PublicGameState> | null
  myCards: Card[] | null
  lastResults: HandResult[] | null
  isMyTurn: boolean
  playerAvatarKeys: Readonly<Record<string, string>>
  playerActionLabels: Readonly<Record<string, PlayerActionLabel>>
  showdownCards: Readonly<Record<string, Card[]>>
  botDebugDecisions: readonly BotDebugDecision[]
  pendingRebuyPlayerIds: readonly string[]
  raiseAmount: number
  setRaiseAmount: (n: number) => void
  onAction: (a: PlayerAction) => void
  onBack: () => void
  options: TableOptions
  currency: DisplayCurrency
  onRebuy: (playerId: string) => void
  onExportDebugRecord: () => void | Promise<void>
  debugExporting: boolean
  handReplays: readonly HandReplay[]
  archivedHandReplays: readonly HandReplay[]
  sessionStats: any
  playerNames: Map<string, string>
  debugMode: boolean
  setDebugMode: (enabled: boolean) => void
  onExportSessionLog: () => void
  onOpenLegalNotice: (kind: LegalNoticeKind) => void
}) {
  const showDebug = debugMode
  const [exportDialogOpen, setExportDialogOpen] = useState(false)
  const layout = useResponsiveLayout()
  const runtime = getAppRuntime()

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === 'd') {
        e.preventDefault()
        setDebugMode(!showDebug)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [setDebugMode, showDebug])

  const players = gameState?.players ?? []
  const heroId = 'hero'
  const orderedPlayers = rotatePlayersForTable(players, heroId)
  const tableButtonAssignments = gameState ? getTableButtonAssignments(gameState) : {}
  const phase = gameState?.phase ?? 'waiting'
  const pot = gameState?.pot ?? 0
  const isHandOver = lastResults && lastResults.length > 0
  const displayPot = isHandOver ? 0 : pot
  const wonByPlayer: Record<string, number> = {}
  if (isHandOver) {
    for (const r of lastResults!) {
      if (r.amount > 0) wonByPlayer[r.playerId] = (wonByPlayer[r.playerId] ?? 0) + r.amount
    }
  }
  const community = gameState?.communityCards ?? []
  const inActiveHand = gameState != null && gameState.phase !== 'waiting'
  const bettingContext = gameState?.bettingContext
  const legalActions = bettingContext?.legalActions

  const toCall = legalActions?.callAmount ?? 0
  const canCheck = legalActions?.check ?? false
  const minRaise = bettingContext?.minRaiseTo ?? 0
  const maxRaise = bettingContext?.maxRaiseTo ?? 0
  const canFold = legalActions?.fold ?? false
  const canRaise = !!(
    legalActions?.raise
    || (legalActions?.allInAmount != null && legalActions.allInAmount > (gameState?.currentBet ?? 0))
  )
  const raiseStepSize = calculateChipUnit(
    gameState?.smallBlind ?? options.smallBlind,
    gameState?.bigBlind ?? options.bigBlind,
  )
  const canAct = !!(isMyTurn && inActiveHand && bettingContext?.playerId === heroId)

  return (
    <div className="table-screen-root" data-layout={layout} data-runtime={runtime} style={{
      maxWidth: '100%',
      width: '100%',
      margin: 0,
      padding: '12px 16px 16px',
      display: 'flex',
      flexDirection: 'column',
      fontFamily: 'monospace',
      color: '#e5e7eb',
      background: 'radial-gradient(circle at 50% 0%, #2a2d34 0%, #17191d 35%, #0a0b0d 100%)',
      height: '100vh',
      boxSizing: 'border-box',
      overflow: 'hidden',
    }}>
      <TableStyles />

      <PortraitGuard onBack={onBack} onOpenLegalNotice={() => onOpenLegalNotice('imprint')} />

      <div className="landscape-game" data-testid="landscape-game">
      <div className="compact-toolbar" data-testid="compact-toolbar">
        <div className="compact-toolbar-left">
          <button
            type="button"
            onClick={onBack}
            aria-label="Zurück zum Setup"
            style={actionButtonStyle('#30343c', false)}
          >
            ‹ Setup
          </button>
          <button
            type="button"
            onClick={() => onOpenLegalNotice('imprint')}
            aria-label="Rechtliches: Impressum und Datenschutz"
            aria-haspopup="dialog"
            title="Impressum und Datenschutz"
            style={actionButtonStyle('#30343c', false)}
          >
            ⓘ
          </button>
        </div>
        <div className="compact-toolbar-meta">
          {gameState?.variantId === 'omaha-high' ? 'PLO' : 'NLHE'}
          {' · '}
          {options.smallBlind}/{options.bigBlind}
          {' · '}
          {players.length === 2 ? 'Heads-up' : players.length <= 6 ? '6-max' : 'Full Ring'}
        </div>
        <div className="compact-toolbar-actions">
          <SessionStats
            stats={sessionStats}
            playerNames={playerNames}
            heroId="hero"
            onExport={() => setExportDialogOpen(true)}
            showDebug={showDebug}
            compact
          />
          <button
            type="button"
            onClick={() => {
              if (handReplays.length === 0) return
              openReplayWindow(handReplays, handReplays.length - 1, currency, showDebug)
            }}
            disabled={handReplays.length === 0}
            aria-label="Letzte Hand wiederholen"
            title={handReplays.length > 0 ? 'Letzte Hand wiederholen' : 'Keine Hand verfügbar'}
            style={actionButtonStyle('#30343c', handReplays.length === 0)}
          >
            ↻
          </button>
          <button
            type="button"
            onClick={() => {
              if (archivedHandReplays.length === 0) return
              openReplayWindow(
                archivedHandReplays,
                archivedHandReplays.length - 1,
                currency,
                showDebug,
              )
            }}
            disabled={archivedHandReplays.length === 0}
            aria-label="Hand-Archiv öffnen"
            title={archivedHandReplays.length > 0
              ? `Hand-Archiv öffnen (${archivedHandReplays.length})`
              : 'Noch keine archivierten Hände'}
            style={actionButtonStyle('#30343c', archivedHandReplays.length === 0)}
          >
            ▤
          </button>
        </div>
      </div>

      <div className="game-toolbar desktop-toolbar" style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 16,
        marginBottom: 10,
        flexWrap: 'wrap',
        background: 'linear-gradient(180deg, rgba(22,24,28,0.92) 0%, rgba(10,11,13,0.92) 100%)',
        border: '1px solid rgba(255,255,255,0.06)',
        borderRadius: 12,
        padding: '10px 12px',
      }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 2 }}>
            <div className="game-toolbar-title" style={{ fontSize: 24, fontWeight: 700, letterSpacing: 0.3, color: '#f3f4f6' }}>CPCdigital</div>
            <button
              type="button"
              onClick={() => onOpenLegalNotice('imprint')}
              aria-label="Rechtliches: Impressum und Datenschutz"
              aria-haspopup="dialog"
              title="Impressum und Datenschutz"
              style={{
                padding: '4px 8px', borderRadius: 6, cursor: 'pointer',
                border: '1px solid rgba(255,255,255,0.18)',
                background: '#30343c', color: '#a5dff5', font: 'inherit',
              }}
            >
              ⓘ
            </button>
          </div>
          <div className="game-toolbar-meta" style={{ color: '#8f98a4', fontSize: 11, textTransform: 'uppercase', letterSpacing: 1 }}>
            v{APP_VERSION} · {gameState?.variantId === 'omaha-high' ? 'PLO' : 'NLHE'} · Blinds {options.smallBlind}/{options.bigBlind} · {players.length === 2 ? 'Heads-up' : players.length <= 6 ? '6-max' : 'Full Ring'}
          </div>
        </div>
        <div className="game-toolbar-actions" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <SessionStats
            stats={sessionStats}
            playerNames={playerNames}
            heroId="hero"
            onExport={() => setExportDialogOpen(true)}
            showDebug={showDebug}
          />
          {(() => {
            const hasReplay = handReplays.length > 0
            return (
              <button
                onClick={() => {
                  if (!hasReplay) return
                  openReplayWindow(handReplays, handReplays.length - 1, currency, showDebug)
                }}
                disabled={!hasReplay}
                title={hasReplay ? 'Letzte Hand wiederholen' : 'Keine Hand verfügbar'}
                style={{
                  padding: '10px 14px', borderRadius: 6, border: '1px solid rgba(255,255,255,0.15)',
                  background: hasReplay
                    ? 'linear-gradient(180deg, #30343c 0%, rgba(25,25,25,0.98) 100%)'
                    : '#1f2228',
                  color: hasReplay ? '#9ca3af' : '#4b5563', cursor: hasReplay ? 'pointer' : 'not-allowed',
                  fontFamily: 'monospace', fontSize: 18, lineHeight: 1,
                  boxShadow: hasReplay ? 'inset 0 1px 0 rgba(255,255,255,0.12), 0 8px 18px rgba(0,0,0,0.22)' : 'none',
                  opacity: hasReplay ? 1 : 0.5,
                }}
              >
                ↻
              </button>
            )
          })()}
          <button
            onClick={() => {
              if (archivedHandReplays.length === 0) return
              openReplayWindow(
                archivedHandReplays,
                archivedHandReplays.length - 1,
                currency,
                showDebug,
              )
            }}
            disabled={archivedHandReplays.length === 0}
            title={archivedHandReplays.length > 0
              ? `Hand-Archiv öffnen (${archivedHandReplays.length})`
              : 'Noch keine archivierten Hände'}
            style={{
              padding: '10px 12px', borderRadius: 6,
              border: '1px solid rgba(255,255,255,0.15)',
              background: archivedHandReplays.length > 0
                ? 'linear-gradient(180deg, #30343c 0%, rgba(25,25,25,0.98) 100%)'
                : '#1f2228',
              color: archivedHandReplays.length > 0 ? '#9ca3af' : '#4b5563',
              cursor: archivedHandReplays.length > 0 ? 'pointer' : 'not-allowed',
              fontFamily: 'monospace', fontSize: 15,
              opacity: archivedHandReplays.length > 0 ? 1 : 0.5,
            }}
          >
            Archiv
          </button>
          <button onClick={onBack} style={actionButtonStyle('#30343c', false)}>Zurück zum Setup</button>
        </div>
      </div>

      <div className="game-layout">
        <div className="table-main">
          <div className="table-screen">
            <div className="table-stage">
              <div className="table-shell" style={{
                background: 'radial-gradient(circle at 50% 0%, rgba(44,49,58,0.62) 0%, rgba(17,18,21,0.62) 56%, rgba(10,10,12,0.2) 100%)',
                borderRadius: 24,
                padding: '8px 10px 0',
              }}>
                <PokerTable>
                  <TablePot pot={displayPot} sidePots={gameState?.sidePots} currency={currency} />
                  <CommunityCards cards={community} phase={phase} />
                  <HandResultOverlay results={lastResults ?? []} players={players} currency={currency} />
                  {orderedPlayers.map((player: Player, index: number) => (
                    <Fragment key={player.id}>
                      <BetStack
                        amount={player.roundBet + (wonByPlayer[player.id] ?? 0)}
                        seatIndex={index}
                        seatCount={orderedPlayers.length}
                        currency={currency}
                        isHero={player.id === heroId}
                      />
                      <TablePositionButtons
                        labels={tableButtonAssignments[player.id] ?? []}
                        seatIndex={index}
                        seatCount={orderedPlayers.length}
                        isHero={player.id === heroId}
                      />
                      <PlayerSeat
                        player={player}
                        seatIndex={index}
                        seatCount={orderedPlayers.length}
                        isMe={player.id === heroId}
                        isCurrent={gameState?.currentPlayerId === player.id}
                        avatarKey={playerAvatarKeys[player.id]}
                        actionLabel={playerActionLabels[player.id]}
                        revealedCards={showdownCards[player.id]}
                        myCards={player.id === heroId ? myCards : null}
                        holeCardCount={gameState?.variantId === 'omaha-high' ? 4 : 2}
                        showCards={!!(
                          showdownCards[player.id]
                          || (inActiveHand && player.status !== 'folded' && player.status !== 'waiting')
                        )}
                        currency={currency}
                        startingChips={options.startingChips}
                        rebuyPending={pendingRebuyPlayerIds.includes(player.id)}
                        onRebuy={() => onRebuy(player.id)}
                      />
                    </Fragment>
                  ))}
                </PokerTable>
              </div>
            </div>
          </div>
        </div>

        <div className="bottom-dock">
          <ActionButtons
            isMyTurn={!!isMyTurn}
            canAct={canAct}
            canFold={canFold}
            toCall={toCall}
            currentBet={gameState?.currentBet ?? 0}
            canCheck={canCheck}
            canRaise={canRaise}
            minRaise={minRaise}
            maxRaise={maxRaise}
            potRaiseTo={bettingContext?.potRaiseTo ?? minRaise}
            stepSize={raiseStepSize}
            bigBlind={gameState?.bigBlind ?? options.bigBlind}
            raiseAmount={raiseAmount}
            setRaiseAmount={setRaiseAmount}
            onAction={onAction}
            currency={currency}
            variant={layout === 'compactLandscape'
              ? runtime === 'android' ? 'androidCompact' : 'webCompact'
              : 'desktop'}
          />
        </div>
        {exportDialogOpen && (
          <SessionExportDialog
            onClose={() => setExportDialogOpen(false)}
            onExportSessionLog={onExportSessionLog}
            onExportDebugRecord={onExportDebugRecord}
            debugExporting={debugExporting}
          />
        )}
        {showDebug && (
        <div className="debug-dock">
          <BotDebugInspector
            decisions={botDebugDecisions}
            currency={currency}
            onExportDebugRecord={onExportDebugRecord}
            debugExporting={debugExporting}
          />
        </div>
        )}
      </div>
      </div>
    </div>
  )
}
