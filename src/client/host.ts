// The host's screen: the shared "big screen" everyone watches (a laptop,
// usually AirPlayed to a TV). The host runs the game from here but doesn't
// play; players bet on their phones.

import { DICE_PER_ROLL, FINISH, horseTotals, sum, type PhotoMode } from '../shared/game';
import { BUDGET_PRESETS, MAX_BUDGET, MAX_ROUNDS, type PublicState } from '../shared/protocol';
import { joinUrl, qrSvg } from './qr';
import { dice, horseSvg, HORSE_NUMBERS, photoFinish, raceStatus, track } from './race';
import { roundAwards } from '../shared/awards';
import { gameRecap } from '../shared/recap';
import { finalLeaderboard, gameStats, moments, podium } from './recap-view';
import { awardChips, liveLeaderboard, spotlight } from './awards-view';
import { ANIMAL_LABEL } from '../shared/lineup';
import { avatar, betsTable, esc, historyTable, money, oddsText } from './ui';

export interface HostCtx {
  autoRoll: boolean;
  manualPick: number | null;
  showRace: boolean;
  slideFrom: number[] | null;
  /** Where the photo finish is up to: the track, zooming in, the close-up's entrance, or ready to roll. */
  photoStage: 'track' | 'zoom' | 'intro' | 'ready';
  /** The photo-finish die is being shaken or thrown. */
  rolling: 'shake' | 'bounce' | null;
  /** An animation is playing: hold off rolling again. */
  rollBusy: boolean;
  /** Entering real dice: the ones picked so far, or null when the app rolls. */
  picked: number[] | null;
  /** Lobby: the starting budget being typed, or null. */
  budgetText: string | null;
  /** First showing of this round's results: play the celebration. */
  celebrate: boolean;
}

export function hostScreen(s: PublicState, c: HostCtx): string {
  if (s.phase === 'lobby') return lobby(s, c);
  if (s.phase === 'betting') return betting(s);
  if (s.phase === 'review') return review(s);
  if (c.showRace) return s.mode === 'manual' ? manual(s, c) : race(s, c);
  if (s.phase === 'results') return results(s, c);
  return finished(s, c);
}

const PHOTO_OPTIONS: { mode: PhotoMode; label: string; about: string }[] = [
  { mode: 'chance', label: 'By chance', about: 'Photo finishes happen only when the dice bring horses level at the line.' },
  { mode: 'once', label: 'At least one', about: 'At least one digital race ends in a photo finish, in a surprise round. Manual races and dice you enter yourself can’t be steered, so finish with a digital race rolled by the app.' },
  { mode: 'every', label: 'Every round', about: 'Digital races rolled by the app always end with horses level at the line, settled one die at a time.' },
];

function lobby(s: PublicState, c: HostCtx) {
  const n = s.players.length;
  return `
    <div class="tv-lobby">
      <div class="card center join-panel">
        <h1>Join the race</h1>
        <div class="qr large" role="img" aria-label="QR code to join lobby ${s.code}">${qrSvg(joinUrl(s.code))}</div>
        <p class="muted">Scan with your phone camera, or go to</p>
        <p class="join-url">${esc(location.host)}</p>
        <p class="muted">and enter</p>
        <div class="room-code">${s.code}</div>
      </div>
      <div>
        <div class="card">
          <h2>Players (${n})</h2>
          ${n ? `<div class="name-chips">${s.players.map((p) =>
            `<span class="name-chip ${p.connected ? '' : 'away'}">${avatar(s.code, p)}${esc(p.name)}</span>`).join('')}</div>`
            : '<p class="muted">Waiting for players to scan in…</p>'}
        </div>
        <div class="card">
          <h2>Game settings</h2>
          <div class="setting">
            <span>Rounds</span>
            <div class="stepper">
              <button class="secondary" id="roundsDown" ${s.rounds <= 1 ? 'disabled' : ''} aria-label="Fewer rounds">−</button>
              <span class="value">${s.rounds}</span>
              <button class="secondary" id="roundsUp" ${s.rounds >= MAX_ROUNDS ? 'disabled' : ''} aria-label="More rounds">+</button>
            </div>
          </div>
          <div class="setting budget-setting">
            <span>Starting budget <span class="muted small">(each player)</span></span>
            <div class="budget-picks">
              ${BUDGET_PRESETS.map((b) => `<button class="budget-pick ${s.startBalance === b ? 'on' : ''}" data-budget="${b}" aria-pressed="${s.startBalance === b}">${money(b)}</button>`).join('')}
              <label class="budget-custom ${BUDGET_PRESETS.includes(s.startBalance) ? '' : 'on'}" title="Any amount up to ${money(MAX_BUDGET)}">$<input id="budgetInput" inputmode="numeric" autocomplete="off" maxlength="7" aria-label="Starting budget in dollars" value="${esc(c.budgetText ?? String(s.startBalance))}" /></label>
            </div>
          </div>
          <div class="setting budget-setting">
            <span>📸 Photo finishes</span>
            <div class="budget-picks">
              ${PHOTO_OPTIONS.map((o) => `<button class="budget-pick ${s.photoMode === o.mode ? 'on' : ''}" data-photo-mode="${o.mode}" aria-pressed="${s.photoMode === o.mode}">${o.label}</button>`).join('')}
            </div>
          </div>
          <p class="muted small setting-note">${PHOTO_OPTIONS.find((o) => o.mode === s.photoMode)!.about}</p>
          <p class="muted small">Odds stay hidden until everyone has locked in their bets.</p>
          <button class="primary big" id="start" ${n ? '' : 'disabled'}>${n ? `Start game with ${n} ${n === 1 ? 'player' : 'players'}` : 'Waiting for players…'}</button>
        </div>
      </div>
    </div>`;
}

/** One board per runner: the animal and jockey, their fun facts, the odds and the money on it. */
function oddsBoard(s: PublicState, totals: number[] | null) {
  const p = totals ? sum(totals) : 0;
  return `<div class="odds-board">${HORSE_NUMBERS.map((h) => {
    const t = totals?.[h - 1] ?? 0;
    const o = t === 0 ? 0 : p / t;
    const r = s.lineup?.[h - 1];
    return `
      <div class="odds-card ${r && r.animal !== 'horse' ? `rare animal-${r.animal}` : ''}">
        <div class="odds-horse">${horseSvg(h, r)}${r && r.animal !== 'horse' ? `<span class="rare-tag">${ANIMAL_LABEL[r.animal]}!</span>` : ''}</div>
        <div class="odds-big">${totals ? oddsText(o) : '?'}</div>
        <div class="muted">${totals ? `${money(t)} on #${h}` : 'Odds hidden'}</div>
        ${r ? `<div class="odds-facts"><p>${esc(r.animalFact)}</p><p>${esc(r.jockeyFact)}</p></div>` : ''}
      </div>`;
  }).join('')}</div>
  <p class="pool">${totals ? `Pool <b>${money(p)}</b>` : 'Odds and pool are revealed when everyone has locked in.'}</p>`;
}

function betting(s: PublicState) {
  const waiting = s.players.filter((p) => p.playing && !p.locked).length;
  return `
    <h1 class="tv-title">Place your bets on your phone</h1>
    ${oddsBoard(s, s.totals)}
    <div class="card">
      <div class="row-between">
        <h2>${waiting ? `Waiting on ${waiting} ${waiting === 1 ? 'player' : 'players'}` : 'Everyone is locked in'}</h2>
        <button class="secondary" id="closeBetting">Close betting now</button>
      </div>
      <div class="name-chips">${s.players.map((p) => `
        <span class="name-chip ${p.connected ? '' : 'away'} ${p.locked ? 'locked' : ''}">
          ${avatar(s.code, p)}${esc(p.name)} ${!p.playing ? '· sitting out' : p.locked ? '✓' : '…'}
        </span>`).join('')}</div>
    </div>`;
}

function review(s: PublicState) {
  const totals = horseTotals(s.players.filter((p) => p.playing).map((p) => p.bets ?? []));
  return `
    <h1 class="tv-title">Bets are in!</h1>
    ${oddsBoard(s, totals)}
    <div class="tv-two">
      <div class="card"><h2>Everyone's bets</h2>${betsTable(s)}</div>
      <div class="card">
        <h2>Start the race</h2>
        <div class="two">
          <button class="primary big" data-race="digital">🎲 Digital race</button>
          <button class="secondary big" data-race="manual">🏁 Manual race</button>
        </div>
        <p class="muted small">Digital: roll 3 dice at a time; each die moves that horse one space; first to ${FINISH} wins. A tie at the line is a photo finish, settled one die at a time. Manual: race for real, then press Finish and pick the winner.</p>
      </div>
    </div>`;
}

/** Roll and auto-roll, or neither while the host is entering real dice. */
function rollButtons(c: HostCtx, label: string) {
  return `
    ${c.picked ? '' : `
      <button class="primary" id="roll" ${c.autoRoll || c.rollBusy ? 'disabled' : ''}>${label}</button>
      <button class="secondary" id="auto">${c.autoRoll ? '⏸ Stop' : '⏩ Auto-roll'}</button>`}
    <button class="secondary" id="pickDice" aria-pressed="${!!c.picked}">${c.picked ? '🎲 Let the app roll' : '✋ Enter dice'}</button>`;
}

/** Enter dice rolled for real: tap a number per die, tap a die to take it back, then move the horses. */
export function dicePicker(picked: number[], count: number, busy: boolean): string {
  const full = picked.length === count;
  const slots = Array.from({ length: count }, (_, i) => picked[i]
    ? `<button class="die h${picked[i]}" data-unpick="${i}" aria-label="Remove the ${picked[i]}">${picked[i]}</button>`
    : '<span class="die empty" aria-hidden="true">?</span>').join('');
  return `
    <div class="card dice-picker" id="dicePicker" role="group" aria-label="Enter the dice you rolled">
      <span class="muted">${count === 1 ? 'What did the die show?' : `What did the ${count} dice show?`}</span>
      <div class="dice">${HORSE_NUMBERS.map((n) =>
        `<button class="die h${n}" data-die="${n}" ${full ? 'disabled' : ''} aria-label="Add a ${n}">${n}</button>`).join('')}</div>
      <div class="dice picked">${slots}</div>
      <button class="primary" id="usePicked" ${full && !busy ? '' : 'disabled'}>${count === 1 ? 'Use this die' : 'Move the horses'}</button>
    </div>`;
}

function race(s: PublicState, c: HostCtx) {
  if (s.photo && (c.photoStage === 'intro' || c.photoStage === 'ready')) {
    const decided = !!s.winner && !c.rolling;
    return `
      ${photoFinish(s, { big: true, intro: c.photoStage === 'intro', rolling: c.rolling })}
      ${!decided ? `
        <div class="race-controls pf-controls">
          ${c.picked ? dicePicker(c.picked, 1, c.rollBusy) : ''}
          ${rollButtons(c, '🎲 Roll the die')}
        </div>` : ''}`;
  }
  return `
    <div class="race-head">
      ${dice(s.lastRoll, true)}
      <span class="muted">Roll ${s.rollCount}</span>
      ${!s.winner ? `
        <div class="race-controls">
          ${rollButtons(c, '🎲 Roll dice')}
        </div>` : ''}
    </div>
    ${!s.winner && !s.photo && c.picked ? dicePicker(c.picked, DICE_PER_ROLL, c.rollBusy) : ''}
    ${track(s, { big: true, from: c.slideFrom, followers: true, zoomOn: c.photoStage === 'zoom' ? s.photo!.horses : null })}
    ${raceStatus(s)}`;
}

function manual(s: PublicState, c: HostCtx) {
  if (!s.manualFinished) {
    return `
      <div class="card center tv-hero">
        <div class="logo" aria-hidden="true">🏁</div>
        <h1>They're off!</h1>
        <p class="muted">Press Finish when the race is over.</p>
        <button class="primary big narrow" id="finish">Finish</button>
      </div>`;
  }
  return `
    <div class="card center tv-hero">
      <h1>Which horse won?</h1>
      <div class="pick large">${HORSE_NUMBERS.map((h) =>
        `<button class="pick-btn ${c.manualPick === h ? 'on' : ''}" data-pick="${h}" aria-label="Horse ${h}">${horseSvg(h, s.lineup?.[h - 1])}</button>`).join('')}</div>
      <button class="primary big narrow" id="confirmWinner" ${c.manualPick ? '' : 'disabled'}>${c.manualPick ? `Horse ${c.manualPick} won` : 'Pick a horse'}</button>
    </div>`;
}

function results(s: PublicState, c: HostCtx) {
  const w = s.winner!;
  const totals = horseTotals(s.players.filter((p) => p.playing).map((p) => p.bets ?? []));
  const last = s.round >= s.rounds;
  const aw = roundAwards(s);
  return `
    <div class="result-strip h${w}-bg">
      <div class="strip-horse">${horseSvg(w, s.lineup?.[w - 1])}</div>
      <div class="strip-title">Horse ${w} wins!</div>
      ${totals[w - 1] === 0 ? `<div class="strip-note">Nobody backed horse ${w}: every stake is lost.</div>` : ''}
    </div>
    ${spotlight(s, aw, true)}
    ${awardChips(s, aw.awards, { large: true })}
    <div class="card lb-card"><h2>Leaderboard · after round ${s.round}</h2>${liveLeaderboard(s, '', { animate: c.celebrate, large: true })}</div>
    <details class="card"><summary><h2>This round's bets</h2></summary>${betsTable(s, w)}</details>
    <button class="primary big narrow" id="next">${last ? 'Final standings' : `Next round (${s.round + 1} of ${s.rounds})`}</button>`;
}

function finished(s: PublicState, c: HostCtx) {
  const recap = gameRecap(s);
  const top = recap.ranked[0];
  return `
    <h1 class="tv-title">${top ? `${esc(top.name)} wins!` : 'Game over'}</h1>
    ${podium(s, recap, { animate: c.celebrate, large: true })}
    ${gameStats(recap)}
    ${recap.moments.length ? `<h2 class="section-title">Biggest moments</h2>${moments(s, recap.moments, { animate: c.celebrate })}` : ''}
    <div class="card"><h2>Final leaderboard</h2>${finalLeaderboard(s, recap, '', true)}</div>
    <details class="card"><summary><h2>Round by round</h2></summary>${historyTable(s)}</details>
    <button class="primary big narrow" id="playAgain">Play again</button>
    <button class="link" id="home">Close lobby</button>`;
}

