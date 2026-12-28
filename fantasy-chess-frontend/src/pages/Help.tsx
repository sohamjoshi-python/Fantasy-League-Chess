import * as React from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ArrowRight, Trophy, Users, Target, BarChart3, HelpCircle, Play, Coins, Store, MessageCircle } from 'lucide-react'
import logo from '../assets/fantasy-league-chess-logo-updated.png'
import { getBrandName, getBrandNameFull } from '../utils/browserDetection';
import { useAuth } from '../contexts/AuthContext';

export type HelpVariant = 'guest' | 'signedIn' | 'onboarding'

interface HelpProps {
  variant?: HelpVariant
}

const signupPath = '/signup?next=/join-league'

function HowToPlayCore({ variant, loading }: { variant: HelpVariant; loading: boolean }) {
  return (
    <div className="min-h-screen bg-white py-10">
      <div className="max-w-3xl mx-auto px-4">
        <div className="text-center mb-8">
          <div className="w-20 h-20 mx-auto mb-2 bg-white rounded-full p-0 shadow-lg border-2 border-royalBlue">
            <img src={logo} alt="Fantasy League Chess Logo" className="w-full h-full object-contain" />
          </div>
          <h1 className="text-3xl font-extrabold text-neutral-900 mb-2 font-serif">How to Play</h1>
          <p className="text-lg text-neutral-700">Five steps. That is the whole game.</p>
        </div>

        <ol className="bg-white rounded-xl shadow-lg p-6 border-2 border-royalBlue space-y-4">
          <li className="flex gap-3">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-royalBlue text-sm font-bold text-white">1</span>
            <p className="text-neutral-800"><span className="font-semibold text-neutral-900">Join a league.</span> A free account starts with 1,000 gems, which cover buy-ins and prizes.</p>
          </li>
          <li className="flex gap-3">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-royalBlue text-sm font-bold text-white">2</span>
            <p className="text-neutral-800"><span className="font-semibold text-neutral-900">Draft 10 real chess players.</span> Everyone gets 100 coins for the draft.</p>
          </li>
          <li className="flex gap-3">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-royalBlue text-sm font-bold text-white">3</span>
            <p className="text-neutral-800"><span className="font-semibold text-neutral-900">Start 5 of them each week.</span> Lineups lock on Monday.</p>
          </li>
          <li className="flex gap-3">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-royalBlue text-sm font-bold text-white">4</span>
            <p className="text-neutral-800"><span className="font-semibold text-neutral-900">Score from real Titled Tuesday games.</span> Doing better than expected is worth the most.</p>
          </li>
          <li className="flex gap-3">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-royalBlue text-sm font-bold text-white">5</span>
            <p className="text-neutral-800"><span className="font-semibold text-neutral-900">Most points wins.</span> Everyone gets half their buy-in back. The other half is split 50% / 30% / 20% for 1st, 2nd, and 3rd.</p>
          </li>
        </ol>

        <p className="mt-4 text-sm text-neutral-600 text-center">
          Gems stay on your account. Coins stay inside the league: 100 at the draft, then 50 every week to trade.
        </p>

        <div className="mt-8 flex flex-col sm:flex-row gap-3 justify-center">
          {loading && variant === 'guest' ? null : variant === 'guest' ? (
            <Link to={signupPath} className="px-6 py-3 rounded-lg bg-[#1e293b] hover:bg-royalBlue text-white font-semibold text-center shadow-lg">
              Create a free account
            </Link>
          ) : (
            <Link to="/join-league" className="px-6 py-3 rounded-lg bg-[#1e293b] hover:bg-royalBlue text-white font-semibold text-center shadow-lg">
              Join a league
            </Link>
          )}
          {variant === 'onboarding' && (
            <Link to="/dashboard" className="px-6 py-3 rounded-lg bg-white border-2 border-neutral-300 text-neutral-800 font-semibold text-center hover:bg-neutral-50">
              Dashboard
            </Link>
          )}
          <Link to="/help/rules" className="px-6 py-3 rounded-lg bg-white border-2 border-royalBlue text-royalBlue font-semibold text-center hover:bg-royalBlue hover:text-white">
            Full rules
          </Link>
        </div>
      </div>
    </div>
  )
}

const Help: React.FC<HelpProps> = ({ variant }) => {
  const { user, loading } = useAuth();
  const location = useLocation();
  const resolvedVariant: HelpVariant = variant ?? (user ? 'signedIn' : 'guest')
  if (location.pathname !== '/help/rules') {
    return <HowToPlayCore variant={resolvedVariant} loading={loading} />
  }
  
  return (
    <div className="min-h-screen bg-white py-10">
      <div className="max-w-4xl mx-auto px-4">
        {/* Header */}
        <div className="text-center mb-8">
          <div className="w-20 h-20 mx-auto mb-2 bg-white rounded-full p-0 shadow-lg border-2 border-royalBlue">
            <img src={logo} alt="Fantasy League Chess Logo" className="w-full h-full object-contain" />
          </div>
          <h1 className="text-3xl font-extrabold text-neutral-900 mb-4 font-serif drop-shadow">Full rules</h1>
          <p className="text-lg text-neutral-700">Draft clocks, scoring, prizes, and the details behind <Link to="/help" className="text-royalBlue font-medium hover:underline">how to play</Link>.</p>
        </div>

        {/* Quick Overview */}
        <div className="bg-white rounded-xl shadow-lg p-6 mb-8 border-2 border-royalBlue">
          <h2 className="text-2xl font-bold text-neutral-900 mb-4 flex items-center">
            <Trophy className="w-6 h-6 mr-2 text-royalBlue" />
            What is {getBrandName()}?
          </h2>
          <p className="text-neutral-700 mb-4">
            {getBrandNameFull()} is a competitive game where you draft real chess players and earn points based on their performance 
            in actual chess tournaments. Build your dream team, set weekly lineups, trade players in the marketplace, and compete against other players for prizes!
          </p>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mt-6">
            <div className="text-center p-4 bg-neutral-50 rounded-lg border border-royalBlue">
              <Users className="w-8 h-8 mx-auto mb-2 text-royalBlue" />
              <h3 className="font-semibold text-neutral-900">Draft Players</h3>
              <p className="text-sm text-neutral-700">Select from real chess players</p>
            </div>
            <div className="text-center p-4 bg-neutral-50 rounded-lg border border-royalBlue">
              <Target className="w-8 h-8 mx-auto mb-2 text-purple" />
              <h3 className="font-semibold text-neutral-900">Set Lineups</h3>
              <p className="text-sm text-neutral-700">Choose your weekly team</p>
            </div>
            <div className="text-center p-4 bg-neutral-50 rounded-lg border border-royalBlue">
              <Store className="w-8 h-8 mx-auto mb-2 text-gold" />
              <h3 className="font-semibold text-neutral-900">Trade Players</h3>
              <p className="text-sm text-neutral-700">Buy and sell in marketplace</p>
            </div>
            <div className="text-center p-4 bg-neutral-50 rounded-lg border border-royalBlue">
              <Trophy className="w-8 h-8 mx-auto mb-2 text-royalBlue" />
              <h3 className="font-semibold text-neutral-900">Win Prizes</h3>
              <p className="text-sm text-neutral-700">Compete for gem rewards</p>
            </div>
          </div>
        </div>

        {/* Currency System Overview */}
        <div className="bg-white rounded-xl shadow-lg p-6 mb-8 border-2 border-royalBlue">
          <h2 className="text-2xl font-bold mb-4 flex items-center text-neutral-900">
            <Coins className="w-6 h-6 mr-2 text-royalBlue" />
            Gems and Coins
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <h3 className="font-semibold mb-2 text-neutral-900">Gems (💎) — your account</h3>
              <p className="text-sm mb-2 text-neutral-700">Gems are used outside a league:</p>
              <ul className="text-sm mt-2 space-y-1 text-neutral-700">
                <li>• Join or create leagues (buy-in)</li>
                <li>• Buy avatars</li>
                <li>• Collect league prizes and rank bonuses</li>
              </ul>
            </div>
            <div>
              <h3 className="font-semibold mb-2 text-neutral-900">Coins (🪙) — inside a league</h3>
              <p className="text-sm mb-2 text-neutral-700">Everyone starts the draft with 100 coins. You also get <strong>50 coins</strong> each week to buy, sell, and trade players, plus <strong>20 coins</strong> any week you win your head-to-head matchup.</p>
              <p className="text-sm mb-2 text-neutral-700">End-of-league gem bonuses:</p>
              <ul className="text-sm mt-2 space-y-1 text-neutral-700">
                <li>• <strong>1st Place:</strong> 50 bonus gems</li>
                <li>• <strong>2nd Place:</strong> 40 bonus gems</li>
                <li>• <strong>3rd Place:</strong> 30 bonus gems</li>
                <li>• <strong>4th Place:</strong> 20 bonus gems</li>
                <li>• <strong>5th+ Place:</strong> 10 bonus gems</li>
              </ul>
            </div>
          </div>
        </div>

        {/* Step-by-Step Instructions */}
        <div className="space-y-8">
          {/* Step 1: Joining a League */}
          <div className="bg-white rounded-xl shadow-lg p-6 border-2 border-royalBlue">
            <div className="flex items-center mb-4">
              <div className="w-8 h-8 bg-royalBlue text-white rounded-full flex items-center justify-center font-bold mr-4">1</div>
              <h2 className="text-xl font-bold text-neutral-900">Join or Create a League</h2>
            </div>
            <div className="ml-12 space-y-4">
              <div className="flex items-start">
                <ArrowRight className="w-5 h-5 text-royalBlue mt-0.5 mr-3 flex-shrink-0" />
                <div>
                  <h3 className="font-semibold text-neutral-900">Create a New League</h3>
                  <p className="text-neutral-700">Click "Create League" and set your league details:</p>
                  <ul className="list-disc list-inside text-neutral-700 mt-2 space-y-1">
                    <li>League name and description</li>
                    <li>Buy-in amount (in gems)</li>
                    <li>Start date (must be at least 7 days from today)</li>
                    <li>Maximum number of players (up to 20)</li>
                  </ul>
                </div>
              </div>
              <div className="flex items-start">
                <ArrowRight className="w-5 h-5 text-royalBlue mt-0.5 mr-3 flex-shrink-0" />
                <div>
                  <h3 className="font-semibold text-neutral-900">Join an Existing League</h3>
                  <p className="text-neutral-700">Open the invite link from the league creator, enter their join code, or browse public leagues.</p>
                </div>
              </div>
              <div className="bg-neutral-50 p-4 rounded-lg border border-royalBlue">
                <p className="text-sm text-neutral-700">
                  <strong>Tip:</strong> You can join as many leagues as you want at the same time. Each league costs gems to join!
                </p>
              </div>
              <div className="bg-blue-50 p-4 rounded-lg border border-blue-200 my-4">
                <h4 className="font-semibold text-blue-900 mb-1">What is the Start Date?</h4>
                <p className="text-sm text-blue-900">
                  The <strong>start date</strong> is when your league officially begins and points start accumulating for all teams. New leagues must start at least <strong>7 days</strong> from today. <br/>
                  <strong>Important:</strong> The owner can start the turn-based marketplace immediately, schedule an earlier date, or leave it to open one week before the start date. A scheduled draft opens at 10:00 AM Pacific and still has to be at least a week before the league starts. No points are earned before the start date, and no new members can join after the marketplace starts.
                </p>
              </div>
              <div className="bg-blue-50 p-4 rounded-lg border border-blue-200 my-4">
                <h4 className="font-semibold text-blue-900 mb-1">League Wins Leaderboard Rules</h4>
                <p className="text-sm text-blue-900">
                  Only leagues with <strong>more than 5 players</strong> and <strong>no bots</strong> count toward the "Most League Wins" leaderboard. This ensures fair competition and prevents abuse.
                </p>
              </div>
            </div>
          </div>

          {/* Step 2: The Draft */}
          <div className="bg-white rounded-xl shadow-lg p-6 border-2 border-royalBlue">
            <div className="flex items-center mb-4">
              <div className="w-8 h-8 bg-purple text-white rounded-full flex items-center justify-center font-bold mr-4">2</div>
              <h2 className="text-xl font-bold text-neutral-900">Participate in the Draft</h2>
            </div>
            <div className="ml-12 space-y-4">
              {/* Bot info section */}
              <div className="flex items-start">
                <ArrowRight className="w-5 h-5 text-purple mt-0.5 mr-3 flex-shrink-0" />
                <div>
                  <h3 className="font-semibold text-neutral-900">Play Solo or Fill Leagues with Bots</h3>
                  <p className="text-neutral-700">
                    <strong>New:</strong> You can add a bot to your league! Bots will automatically draft and set lineups, letting you play by yourself or fill out leagues with fewer people. Just click <span className="font-semibold">Add Bot</span> on your league page before starting the draft.
                  </p>
                </div>
              </div>
              <div className="flex items-start">
                <ArrowRight className="w-5 h-5 text-purple mt-0.5 mr-3 flex-shrink-0" />
                <div>
                  <h3 className="font-semibold text-neutral-900">Wait for All Members</h3>
                  <p className="text-neutral-700">
                    <strong>Important:</strong> Only start the draft once ALL intended members have joined your league. 
                    Once the draft begins, no new players can join, and the draft order is locked in place.
                  </p>
                </div>
              </div>
              <div className="flex items-start">
                <ArrowRight className="w-5 h-5 text-purple mt-0.5 mr-3 flex-shrink-0" />
                <div>
                  <h3 className="font-semibold text-neutral-900">Snake Draft Format</h3>
                  <p className="text-neutral-700 mb-2">The snake draft ensures fair player selection by reversing the order each round. This gives everyone equal opportunity to get top players:</p>
                  <div className="bg-neutral-50 p-3 rounded border text-sm text-neutral-700 mb-2">
                    <div className="font-semibold mb-1">Example with 4 players:</div>
                    <div>Round 1: Player 1 → Player 2 → Player 3 → Player 4</div>
                    <div>Round 2: Player 4 → Player 3 → Player 2 → Player 1</div>
                    <div>Round 3: Player 1 → Player 2 → Player 3 → Player 4</div>
                    <div className="mt-1 text-xs text-neutral-600">3 rounds total, then the open marketplace</div>
                  </div>
                  <p className="text-neutral-700 text-sm mb-2">
                    <strong>Why Snake Draft?</strong> This format ensures fairness - Player 1 gets first pick in odd rounds, but Player 4 gets first pick in even rounds. Everyone gets equal access to top talent!
                  </p>
                  <p className="text-neutral-700 text-sm">
                    <strong>Pick clock:</strong> Each turn is timed so the 3-round snake draft finishes before the league start date. Small leagues can still get up to 12 hours per pick; large leagues get a shorter clock (minimum 15 minutes). You'll get an email when it's your turn. If you don't pick, that turn is skipped. Any remaining snake picks are skipped when the league starts, and missed players can still be bought in the regular marketplace.
                  </p>
                  <p className="text-neutral-700 text-sm mt-2">
                    <strong>End turn:</strong> You can leave the snake draft even if you still have coins, for example to save them for a later purchase in the regular marketplace. You stay in the league and keep any players you already drafted.
                  </p>
                </div>
              </div>
              <div className="flex items-start">
                <ArrowRight className="w-5 h-5 text-purple mt-0.5 mr-3 flex-shrink-0" />
                <div>
                  <h3 className="font-semibold text-neutral-900">Choose Your Players</h3>
                  <p className="text-neutral-700">Select from real chess players with different Elo ratings. High Elo does not automatically mean high fantasy scores — players earn the most when they beat Elo expectation or play cleaner than their own usual ACL.</p>
                </div>
              </div>
              <div className="flex items-start">
                <ArrowRight className="w-5 h-5 text-purple mt-0.5 mr-3 flex-shrink-0" />
                <div>
                  <h3 className="font-semibold text-neutral-900">Build Your Team</h3>
                  <p className="text-neutral-700">You'll draft 10 players total. These form your roster for the entire league season.</p>
                </div>
              </div>
              <div className="bg-red-50 p-4 rounded-lg border border-red-200">
                <p className="text-sm text-red-800">
                  <strong>⚠️ Critical:</strong> Make sure all your intended league members have joined before starting the draft. 
                  Once started, the draft cannot be paused and no new members can join!
                </p>
              </div>
              <div className="bg-neutral-50 p-4 rounded-lg border border-royalBlue">
                <p className="text-sm text-neutral-700">
                  <strong>Strategy:</strong> Consider player consistency, recent form, and upcoming tournaments when drafting!
                </p>
              </div>
            </div>
          </div>

          {/* Step 3: Setting Lineups */}
          <div className="bg-white rounded-xl shadow-lg p-6 border-2 border-royalBlue">
            <div className="flex items-center mb-4">
              <div className="w-8 h-8 bg-royalBlue text-white rounded-full flex items-center justify-center font-bold mr-4">3</div>
              <h2 className="text-xl font-bold text-neutral-900">Set Your Weekly Lineup</h2>
            </div>
            <div className="ml-12 space-y-4">
              <div className="flex items-start">
                <ArrowRight className="w-5 h-5 text-royalBlue mt-0.5 mr-3 flex-shrink-0" />
                <div>
                  <h3 className="font-semibold text-neutral-900">Choose 5 Players</h3>
                  <p className="text-neutral-700">Each week, select 5 players from your 10-player roster to start in your lineup.</p>
                </div>
              </div>
              <div className="flex items-start">
                <ArrowRight className="w-5 h-5 text-royalBlue mt-0.5 mr-3 flex-shrink-0" />
                <div>
                  <h3 className="font-semibold text-neutral-900">Weekly Deadlines</h3>
                  <p className="text-neutral-700">Lineups lock at the start of each week (Monday). Make sure to set your lineup before the deadline!</p>
                </div>
              </div>
              <div className="flex items-start">
                <ArrowRight className="w-5 h-5 text-royalBlue mt-0.5 mr-3 flex-shrink-0" />
                <div>
                  <h3 className="font-semibold text-neutral-900">Strategic Decisions</h3>
                  <p className="text-neutral-700">Consider which players are competing in tournaments that week and their recent performance.</p>
                </div>
              </div>
              <div className="bg-neutral-50 p-4 rounded-lg border border-royalBlue">
                <p className="text-sm text-neutral-700">
                  <strong>Important:</strong> You can change your lineup anytime before the weekly deadline. After that, it's locked for the week!
                </p>
              </div>
            </div>
          </div>

          {/* Step 4: Marketplace Trading */}
          <div className="bg-white rounded-xl shadow-lg p-6 border-2 border-royalBlue">
            <div className="flex items-center mb-4">
              <div className="w-8 h-8 bg-gold text-white rounded-full flex items-center justify-center font-bold mr-4">4</div>
              <h2 className="text-xl font-bold text-neutral-900">Trade Players in the Marketplace</h2>
            </div>
            <div className="ml-12 space-y-4">
              <div className="flex items-start">
                <ArrowRight className="w-5 h-5 text-gold mt-0.5 mr-3 flex-shrink-0" />
                <div>
                  <h3 className="font-semibold text-neutral-900">Two Marketplace Types</h3>
                  <p className="text-neutral-700">There are two ways to trade players:</p>
                  <ul className="list-disc list-inside text-neutral-700 mt-2 space-y-1">
                    <li><strong>Turn-Based Marketplace:</strong> Take turns buying players. Each turn has a pick clock that shrinks so the draft finishes before the league starts (up to 12 hours, as little as 15 minutes). If you don't pick, the turn is skipped. You can also end your turn to leave the rest of the snake draft and keep remaining coins for later. The owner can start it immediately, schedule an earlier date at 10:00 AM Pacific, or leave it to start automatically one week before the league start date. A scheduled date still has to be at least a week before the league starts.</li>
                    <li><strong>Regular Marketplace:</strong> After the snake draft ends, buy and sell players freely throughout the season</li>
                  </ul>
                </div>
              </div>
              <div className="flex items-start">
                <ArrowRight className="w-5 h-5 text-gold mt-0.5 mr-3 flex-shrink-0" />
                <div>
                  <h3 className="font-semibold text-neutral-900">Buying Players</h3>
                  <p className="text-neutral-700">Use your coins to purchase players from other league members or the system. Player prices are based on their ELO rating.</p>
                </div>
              </div>
              <div className="flex items-start">
                <ArrowRight className="w-5 h-5 text-gold mt-0.5 mr-3 flex-shrink-0" />
                <div>
                  <h3 className="font-semibold text-neutral-900">Selling Players</h3>
                  <p className="text-neutral-700">Sell players you no longer want for coins. You can sell to other players or back to the system for 80% of their original value.</p>
                </div>
              </div>
              <div className="bg-neutral-50 p-4 rounded-lg border border-royalBlue">
                <p className="text-sm text-neutral-700">
                  <strong>Strategy:</strong> Use the marketplace to improve your team throughout the season! Monitor player performance and trade accordingly.
                </p>
              </div>
            </div>
          </div>

          {/* Step 5: Scoring System */}
          <div className="bg-white rounded-xl shadow-lg p-6 border-2 border-royalBlue">
            <div className="flex items-center mb-4">
              <div className="w-8 h-8 bg-purple text-white rounded-full flex items-center justify-center font-bold mr-4">5</div>
              <h2 className="text-xl font-bold text-neutral-900">Understanding Scoring</h2>
            </div>
            <div className="ml-12 space-y-4">
              <div className="flex items-start">
                <ArrowRight className="w-5 h-5 text-purple mt-0.5 mr-3 flex-shrink-0" />
                <div>
                  <h3 className="font-semibold text-neutral-900">Player Performance Points</h3>
                  <p className="text-neutral-700">Each tournament game scores fantasy points from four pieces:</p>
                  <ul className="list-disc list-inside text-neutral-700 mt-2 space-y-1">
                    <li><strong>Game result:</strong> a small bonus for winning or drawing</li>
                    <li><strong>Surprise:</strong> extra points when the result is better than the rating expected</li>
                    <li><strong>Accuracy:</strong> a modest bonus or penalty vs that player's own usual ACL</li>
                    <li><strong>Consistency:</strong> +3 if the game is at least 5 ACL better than their usual play</li>
                  </ul>
                </div>
              </div>
              <div className="flex items-start">
                <ArrowRight className="w-5 h-5 text-purple mt-0.5 mr-3 flex-shrink-0" />
                <div>
                  <h3 className="font-semibold text-neutral-900">Weekly Totals</h3>
                  <p className="text-neutral-700">Your lineup's total points are the sum of all 5 players' points for that week.</p>
                </div>
              </div>
              <div className="flex items-start">
                <ArrowRight className="w-5 h-5 text-purple mt-0.5 mr-3 flex-shrink-0" />
                <div>
                  <h3 className="font-semibold text-neutral-900">Season Long Competition</h3>
                  <p className="text-neutral-700">Points accumulate throughout the league season. The player with the most total points at the end wins!</p>
                </div>
              </div>
              <div className="bg-neutral-50 p-4 rounded-lg border border-royalBlue mb-4">
                <h4 className="font-semibold text-neutral-900 mb-2">What is Average Centipawn Loss (ACL)?</h4>
                <p className="text-sm text-neutral-700 mb-3">
                  <strong>Average Centipawn Loss (ACL)</strong> is a chess accuracy metric that measures how precisely a player moves compared to the best possible moves (as determined by chess engines). Think of it as a "chess accuracy score" where:
                </p>
                <ul className="text-sm text-neutral-700 mb-3 space-y-1">
                  <li>• <strong>Lower ACL = Better Play</strong> (more accurate moves)</li>
                  <li>• <strong>Higher ACL = Worse Play</strong> (more mistakes)</li>
                  <li>• <strong>0 ACL = Perfect Play</strong> (played the best move every time)</li>
                  <li>• <strong>100 ACL = Poor Play</strong> (made significant mistakes)</li>
                </ul>
                <p className="text-sm text-neutral-700">
                  In {getBrandName()}, ACL is compared to <strong>that player's own historical average</strong>, not to the rest of the field. A Super GM does not score extra just for being more accurate than a CM. They score when they play cleaner than <em>their usual selves</em>. A CM who upsets a much higher-rated opponent can outscore a Super GM who wins as expected.
                </p>
              </div>
              <div className="bg-neutral-50 p-4 rounded-lg border border-royalBlue mb-4">
                <h4 className="font-semibold text-neutral-900 mb-2">Complete Scoring Formula</h4>
                <p className="text-sm text-neutral-700 mb-3">
                  Fantasy points are calculated per game. Upsets vs Elo are the largest term; accuracy vs a player's own baseline is a smaller adjustment:
                </p>
                <div className="bg-white p-3 rounded border text-sm font-mono text-neutral-800 mb-3">
                  <div className="mb-2"><strong>Raw Points =</strong></div>
                  <div className="ml-4 mb-1">0.5 × Game Result</div>
                  <div className="ml-4 mb-1">+ 7.0 × (Result − Expected Score)</div>
                  <div className="ml-4 mb-1">+ 0.8 × (Player's Usual ACL − This Game's ACL)</div>
                  <div className="ml-4 mb-1">+ 3.0 if this game is at least 5 ACL better than their usual ACL</div>
                  <div className="mt-2"><strong>Final Points =</strong> Raw Points (capped between −12 and +12)</div>
                </div>
                <div className="text-sm text-neutral-700 space-y-2">
                  <div><strong>• Game Result:</strong> 1.0 for win, 0.5 for draw, 0.0 for loss</div>
                  <div><strong>• Expected Score:</strong> Calculated from Elo (1 / (1 + 10^((opponent_elo − player_elo) / 400)))</div>
                  <div><strong>• Surprise:</strong> How much better or worse the result was than that Elo expectation. This is the main scoring term, so beating a much higher-rated opponent scores far more than a routine favorite win.</div>
                  <div><strong>• ACL Delta:</strong> How much cleaner or sloppier this game was versus <em>that player's</em> historical average ACL. Lower ACL is better. Super GMs are judged against Super-GM-level accuracy, not against CMs.</div>
                  <div><strong>• Consistency Bonus:</strong> A flat +3 when the game is at least 5 ACL better than that player's own average</div>
                </div>
              </div>
              <div className="bg-neutral-50 p-4 rounded-lg border border-royalBlue mb-4">
                <h4 className="font-semibold text-neutral-900 mb-2">Two Currencies</h4>
                <p className="text-sm text-neutral-700 mb-3">
                  Gems and coins are separate. Gems are your account. Coins stay inside a league.
                </p>
                <div className="space-y-3">
                  <div className="bg-blue-50 p-3 rounded border">
                    <div className="flex items-center mb-2">
                      <span className="text-2xl mr-2">💎</span>
                      <h5 className="font-semibold text-blue-900">GEMS — account currency</h5>
                    </div>
                    <ul className="text-sm text-blue-800 space-y-1">
                      <li>• Join leagues (buy-in)</li>
                      <li>• Buy avatars</li>
                      <li>• Earn prizes and rank bonuses when a league ends</li>
                    </ul>
                  </div>
                  <div className="bg-green-50 p-3 rounded border">
                    <div className="flex items-center mb-2">
                      <span className="text-2xl mr-2">🪙</span>
                      <h5 className="font-semibold text-green-900">COINS — in-league currency</h5>
                    </div>
                    <ul className="text-sm text-green-800 space-y-1">
                      <li>• 100 coins at the start of the draft</li>
                      <li>• 50 more coins every week to buy, sell, and trade</li>
                      <li>• 20 more for winning your weekly head-to-head. Your starters face your opponent's in rating order, and whoever wins more of those battles gets the coins. A tie pays nothing.</li>
                      <li>• Leftover draft coins stay available in the regular marketplace</li>
                    </ul>
                  </div>
                </div>
              </div>
              <div className="bg-neutral-50 p-4 rounded-lg border border-royalBlue">
                <p className="text-sm text-neutral-700">
                  <strong>Pro Tip:</strong> Check the "Point Breakdown" section to see exactly how each player earned their points!
                </p>
              </div>
            </div>
          </div>

          {/* Step 6: Winning and Prizes */}
          <div className="bg-white rounded-xl shadow-lg p-6 border-2 border-royalBlue">
            <div className="flex items-center mb-4">
              <div className="w-8 h-8 bg-royalBlue text-white rounded-full flex items-center justify-center font-bold mr-4">6</div>
              <h2 className="text-xl font-bold text-neutral-900">Winning and Prizes</h2>
            </div>
            <div className="ml-12 space-y-4">
              <div className="flex items-start">
                <ArrowRight className="w-5 h-5 text-royalBlue mt-0.5 mr-3 flex-shrink-0" />
                <div>
                  <h3 className="font-semibold text-neutral-900">League Champion</h3>
                  <p className="text-neutral-700">The player with the highest total points at the end of the league season wins the championship!</p>
                </div>
              </div>
              <div className="flex items-start">
                <ArrowRight className="w-5 h-5 text-royalBlue mt-0.5 mr-3 flex-shrink-0" />
                <div>
                  <h3 className="font-semibold text-neutral-900">Prize Pool</h3>
                  <p className="text-neutral-700">Every buy-in goes into one pot. Each manager gets half their buy-in back, and the other half is split 50% to 1st, 30% to 2nd, and 20% to 3rd.</p>
                </div>
              </div>
              <div className="flex items-start">
                <ArrowRight className="w-5 h-5 text-royalBlue mt-0.5 mr-3 flex-shrink-0" />
                <div>
                  <h3 className="font-semibold text-neutral-900">Standings Bonus</h3>
                  <p className="text-neutral-700">All players receive bonus gems based on their final rank (1st: 50 gems, 2nd: 40 gems, etc.).</p>
                </div>
              </div>
              <div className="flex items-start">
                <ArrowRight className="w-5 h-5 text-royalBlue mt-0.5 mr-3 flex-shrink-0" />
                <div>
                  <h3 className="font-semibold text-neutral-900">Automatic Payout</h3>
                  <p className="text-neutral-700">Prizes are automatically processed when the league ends and distributed to all participants.</p>
                </div>
              </div>
              <div className="bg-neutral-50 p-4 rounded-lg border border-royalBlue">
                <p className="text-sm text-neutral-700">
                  <strong>Example:</strong> In a 10-player league with 100 gem buy-ins, the pot is 1000. Each manager gets 50 back. Of the remaining 500, 1st gets 250, 2nd gets 150, and 3rd gets 100. 1st also gets the 50 gem rank bonus.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Tips and Strategies */}
        <div className="bg-white rounded-xl shadow-lg p-6 mt-8 border-2 border-royalBlue">
          <h2 className="text-2xl font-bold text-neutral-900 mb-4 flex items-center">
            <BarChart3 className="w-6 h-6 mr-2 text-purple" />
            Pro Tips & Strategies
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
            <div>
              <h3 className="font-semibold text-neutral-900 mb-2">League Management</h3>
              <ul className="space-y-2 text-neutral-700">
                <li>• <strong>Wait for all intended members before starting draft</strong></li>
                <li>• Communicate with league members about draft timing</li>
                <li>• Set clear expectations for league participation</li>
                <li>• Consider league size when setting buy-in amounts</li>
              </ul>
            </div>
            <div>
              <h3 className="font-semibold text-neutral-900 mb-2">Draft Strategy</h3>
              <ul className="space-y-2 text-neutral-700">
                <li>• Balance high-ELO players with consistent performers</li>
                <li>• Consider players who compete frequently</li>
                <li>• Don't overlook lower-rated players with good form</li>
                <li>• Research upcoming tournaments before drafting</li>
              </ul>
            </div>
            <div>
              <h3 className="font-semibold text-neutral-900 mb-2">Marketplace Strategy</h3>
              <ul className="space-y-2 text-neutral-700">
                <li>• Monitor player performance weekly</li>
                <li>• Buy low on underperforming stars</li>
                <li>• Sell high on overperforming players</li>
                <li>• Use the marketplace to improve your team</li>
              </ul>
            </div>
            <div>
              <h3 className="font-semibold text-neutral-900 mb-2">Lineup Management</h3>
              <ul className="space-y-2 text-neutral-700">
                <li>• Check which players are competing each week</li>
                <li>• Monitor player form and recent results</li>
                <li>• Don't be afraid to bench high-ELO players</li>
                <li>• Set lineups early to avoid missing deadlines</li>
              </ul>
            </div>
          </div>
        </div>

        {/* Getting Started */}
        <div className="bg-gradient-to-r from-royalBlue to-purple rounded-xl shadow-lg p-6 mt-8 text-white">
          <h2 className="text-2xl font-bold mb-4 flex items-center">
            <Play className="w-6 h-6 mr-2" />
            {resolvedVariant === 'guest' ? 'Ready to Start?' : 'Ready to Play?'}
          </h2>
          <p className="text-lg mb-4">
            {resolvedVariant === 'guest'
              ? "Now that you understand how to play, it's time to create an account and join your first league!"
              : "Now that you understand how to play, it's time to join a league or head to your dashboard."}
          </p>
          <div className="flex flex-col sm:flex-row gap-4">
            {loading && !variant ? (
              <div className="flex items-center justify-center py-3">
                <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-white mr-2"></div>
                <span>Loading...</span>
              </div>
            ) : resolvedVariant === 'onboarding' ? (
              <>
                <Link
                  to="/dashboard"
                  className="bg-white text-neutral-900 px-6 py-3 rounded-lg font-semibold hover:bg-neutral-100 transition-colors text-center border border-white shadow-lg"
                >
                  Continue to Dashboard
                </Link>
                <Link
                  to="/join-league"
                  className="bg-transparent border-2 border-white text-white px-6 py-3 rounded-lg font-semibold hover:bg-white hover:text-neutral-900 transition-colors text-center"
                >
                  Join a League
                </Link>
              </>
            ) : resolvedVariant === 'signedIn' ? (
              <>
                <Link
                  to="/join-league"
                  className="bg-white text-neutral-900 px-6 py-3 rounded-lg font-semibold hover:bg-neutral-100 transition-colors text-center border border-white shadow-lg"
                >
                  Join a League
                </Link>
                <Link
                  to="/dashboard"
                  className="bg-transparent border-2 border-white text-white px-6 py-3 rounded-lg font-semibold hover:bg-white hover:text-neutral-900 transition-colors text-center"
                >
                  Go to Dashboard
                </Link>
              </>
            ) : (
              <>
                <Link
                  to={signupPath}
                  className="bg-white text-neutral-900 px-6 py-3 rounded-lg font-semibold hover:bg-neutral-100 transition-colors text-center border border-white shadow-lg"
                >
                  Create Account & Start Playing
                </Link>
                <Link
                  to="/signin"
                  className="bg-transparent border-2 border-white text-white px-6 py-3 rounded-lg font-semibold hover:bg-white hover:text-neutral-900 transition-colors text-center"
                >
                  Sign In
                </Link>
              </>
            )}
          </div>
        </div>

        {/* FAQ Section */}
        <div className="bg-white rounded-xl shadow-lg p-6 mt-8 border-2 border-royalBlue">
          <h2 className="text-2xl font-bold text-neutral-900 mb-6 flex items-center">
            <HelpCircle className="w-6 h-6 mr-2 text-royalBlue" />
            Frequently Asked Questions
          </h2>
          <div className="space-y-4">
            <div>
              <h3 className="font-semibold text-neutral-900">How do I get gems and coins?</h3>
              <p className="text-neutral-700">New users start with 1,000 gems for buy-ins, avatars, and prizes. You can also collect 5 free gems each day you visit; the day resets at midnight Pacific. Inside a league you get 100 coins at draft, then 50 coins every week to trade, plus 20 more whenever you win your weekly head-to-head.</p>
            </div>
            <div>
              <h3 className="font-semibold text-neutral-900">What happens if I don't set a lineup?</h3>
              <p className="text-neutral-700">If you don't set a lineup by the weekly deadline, you'll score 0 points for that week.</p>
            </div>
            <div>
              <h3 className="font-semibold text-neutral-900">Can I trade players?</h3>
              <p className="text-neutral-700">Yes! Use the marketplace to buy and sell players throughout the season. You can trade with other players or sell back to the system.</p>
            </div>
            <div>
              <h3 className="font-semibold text-neutral-900">How long do leagues last?</h3>
              <p className="text-neutral-700">League duration varies by league. Check the start and end dates when joining.</p>
            </div>
            <div>
              <h3 className="font-semibold text-neutral-900">What if a player doesn't compete?</h3>
              <p className="text-neutral-700">Players who don't compete in a given week score 0 points for that week.</p>
            </div>
            <div>
              <h3 className="font-semibold text-neutral-900">When should I start the draft?</h3>
              <p className="text-neutral-700">
                <strong>Only start the draft after ALL intended members have joined.</strong> Once the draft begins, 
                no new players can join the league, and the draft order is permanently locked in place.
              </p>
            </div>
            <div>
              <h3 className="font-semibold text-neutral-900">How does the marketplace work?</h3>
              <p className="text-neutral-700">There are two marketplace types: turn-based (after draft) and regular (throughout season). Use coins to buy players from other members or sell players you no longer want.</p>
            </div>
            <div className="bg-gold-50 p-4 rounded-lg border border-gold-200 my-4">
              <h4 className="font-semibold text-gold-900 mb-1">Profile & Avatar Customizations</h4>
              <p className="text-sm text-gold-900">
                You can spend gems to unlock and equip unique avatars for your profile! Visit your profile page and open the Avatar Shop to browse, purchase, and equip new looks. Show off your style in the standings and on the leaderboard!
              </p>
            </div>
          </div>
        </div>

        {/* Contact & Feedback Section */}
        <div className="bg-white rounded-xl shadow-lg p-6 mb-8 border-2 border-royalBlue">
          <h2 className="text-2xl font-bold text-neutral-900 mb-4 flex items-center">
            <HelpCircle className="w-6 h-6 mr-2 text-royalBlue" />
            Need Help or Have Feedback?
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="text-center p-4 bg-neutral-50 rounded-lg border border-royalBlue">
              <MessageCircle className="w-8 h-8 mx-auto mb-2 text-royalBlue" />
              <h3 className="font-semibold text-neutral-900 mb-2">Share Your Feedback</h3>
              <p className="text-sm text-neutral-700 mb-3">Help us improve by sharing suggestions or reporting bugs</p>
              <Link
                to="/feedback"
                className="inline-block bg-royalBlue text-white px-4 py-2 rounded-lg hover:bg-blue-700 transition-colors"
              >
                Give Feedback
              </Link>
            </div>
            <div className="text-center p-4 bg-neutral-50 rounded-lg border border-royalBlue">
              <HelpCircle className="w-8 h-8 mx-auto mb-2 text-royalBlue" />
              <h3 className="font-semibold text-neutral-900 mb-2">Contact Support</h3>
              <p className="text-sm text-neutral-700 mb-3">Get help with technical issues or account problems</p>
              <a 
                href="mailto:support@fantasyleaguechess.com"
                className="inline-block bg-royalBlue text-white px-4 py-2 rounded-lg hover:bg-blue-700 transition-colors"
              >
                Email Support
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

export default Help 