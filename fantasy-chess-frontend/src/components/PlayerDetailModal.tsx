import React from 'react'
import { X, ExternalLink, TrendingUp, Trophy, Target } from 'lucide-react'
import { ChessPlayer } from '../types'
import { useNavigate } from 'react-router-dom'
import { chessTitleForHandle, chessTitleLong } from '../lib/chessTitle'
import { ordinal } from '../lib/weeklyRecap'
import AppDialog, { DialogClose } from './ui/AppDialog'

interface PlayerDetailModalProps {
  player: ChessPlayer
  onClose: () => void
  /** Keep the current page; history opens in a new tab. */
  historyInNewTab?: boolean
}

const PlayerDetailModal: React.FC<PlayerDetailModalProps> = ({ player, onClose, historyInNewTab = false }) => {
  const navigate = useNavigate()
  const hasCareer = player.tt_career_games !== null && player.tt_career_games !== undefined
  const historyPath = `/player/${player.id}`
  const chessComHandle = player.username || player.name.toLowerCase().replace(/\s+/g, '')
  const titleCode = chessTitleForHandle(player.username || player.name, player.title)
  const titleLong = chessTitleLong(titleCode)

  const handleViewHistory = () => {
    navigate(historyPath)
    onClose()
  }

  return (
    <AppDialog open onClose={onClose} labelledBy="player-detail-title">
        {/* Header */}
        <div className="sticky top-0 bg-gradient-to-r from-royalBlue to-blue-600 text-white p-4 sm:p-6 rounded-t-xl flex justify-between items-start gap-3">
          <div className="flex-1 min-w-0">
            <h1 id="player-detail-title" className="text-2xl sm:text-3xl font-bold mb-2 break-words tracking-tight">{player.name}</h1>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="bg-white/20 px-3 py-1 rounded-full">
                ELO: {player.elo}
              </span>
              {titleCode ? (
                <span className="bg-white/20 px-3 py-1 rounded-full">
                  {titleCode}
                </span>
              ) : null}
            </div>
          </div>
          <DialogClose className="text-white hover:bg-white/20 p-2 rounded-lg transition-colors min-h-11 min-w-11">
            <X className="w-6 h-6" aria-hidden="true" />
          </DialogClose>
        </div>

        {/* Content */}
        <div className="p-6 space-y-6">
          {/* Quick Stats */}
          <div className="grid grid-cols-1 min-[360px]:grid-cols-3 gap-4">
            <div className="bg-blue-50 p-4 rounded-lg text-center">
              <Trophy className="w-8 h-8 mx-auto mb-2 text-royalBlue" />
              <div className="text-2xl font-bold text-royalBlue">{player.elo}</div>
              <div className="text-sm text-gray-600">Rating</div>
            </div>
            <div className="bg-green-50 p-4 rounded-lg text-center">
              <Target className="w-8 h-8 mx-auto mb-2 text-green-600" />
              <div className="text-2xl font-bold text-green-600">
                {player.accuracy?.toFixed(1) || player.average_centipawn_loss?.toFixed(1) || 'N/A'}
              </div>
              <div className="text-sm text-gray-600">Avg ACL</div>
            </div>
            <div className="bg-amber-50 p-4 rounded-lg text-center">
              <TrendingUp className="w-8 h-8 mx-auto mb-2 text-amber-600" />
              <div className="text-2xl font-bold text-amber-600">
                {hasCareer ? (player.tt_career_games ?? 0).toLocaleString() : player.games || '0'}
              </div>
              <div className="text-sm text-gray-600">{hasCareer ? 'Titled Tuesday Games' : 'Games Tracked'}</div>
            </div>
          </div>

          {hasCareer && (
            <div className="grid grid-cols-2 min-[480px]:grid-cols-4 gap-4 text-center">
              <div className="border border-gray-200 p-3 rounded-lg">
                <div className="text-lg font-bold text-gray-900">{player.tt_career_events ?? 0}</div>
                <div className="text-xs text-gray-600">Events</div>
              </div>
              <div className="border border-gray-200 p-3 rounded-lg">
                <div className="text-lg font-bold text-gray-900">
                  {player.tt_career_wins ?? 0}–{player.tt_career_draws ?? 0}–{player.tt_career_losses ?? 0}
                </div>
                <div className="text-xs text-gray-600">W-D-L</div>
              </div>
              <div className="border border-gray-200 p-3 rounded-lg">
                <div className="text-lg font-bold text-gray-900">
                  {player.tt_best_finish ? ordinal(player.tt_best_finish) : '-'}
                </div>
                <div className="text-xs text-gray-600">Best Finish</div>
              </div>
              <div className="border border-gray-200 p-3 rounded-lg">
                <div className="text-lg font-bold text-amber-600">{player.tt_event_wins ?? 0}</div>
                <div className="text-xs text-gray-600">Event Wins</div>
              </div>
            </div>
          )}

          {/* About */}
          <div className="bg-gray-50 p-4 rounded-lg">
            <h3 className="font-semibold text-lg mb-3 text-gray-900">About</h3>
            <div className="space-y-2 text-gray-700">
              <p><strong>Full Name:</strong> {player.name}</p>
              {titleLong ? (
                <p><strong>Title:</strong> {titleLong}</p>
              ) : null}
              <p><strong>Rating:</strong> {player.elo}</p>
              {player.country && <p><strong>Country:</strong> {player.country}</p>}
            </div>
          </div>

          {/* Chess.com Link */}
          <a
            href={`https://www.chess.com/member/${chessComHandle}`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center gap-2 w-full bg-green-600 hover:bg-green-700 text-white font-semibold py-3 px-4 rounded-lg transition-colors"
          >
            <ExternalLink className="w-5 h-5" />
            View Profile on Chess.com
            <span className="sr-only"> (opens in a new tab)</span>
          </a>

          {historyInNewTab ? (
            <a
              href={historyPath}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full bg-royalBlue hover:bg-blue-700 text-white font-semibold py-3 px-4 rounded-lg transition-colors flex items-center justify-center gap-2"
            >
              <Trophy className="w-5 h-5" />
              View Complete Titled Tuesday History
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          ) : (
            <button
              type="button"
              onClick={handleViewHistory}
              className="w-full bg-royalBlue hover:bg-blue-700 text-white font-semibold py-3 px-4 rounded-lg transition-colors flex items-center justify-center gap-2"
            >
              <Trophy className="w-5 h-5" />
              View Complete Titled Tuesday History
            </button>
          )}

          {/* Performance Note */}
          <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-4">
            <p className="text-sm text-yellow-800">
              <strong>💡 Pro Tip:</strong> Check their full history to see performance trends, 
              past tournament results, and detailed game statistics from previous Titled Tuesdays.
            </p>
          </div>
        </div>
    </AppDialog>
  )
}

export default PlayerDetailModal

