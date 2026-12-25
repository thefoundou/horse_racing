// Messages between the browser and a lobby's Durable Object, over WebSocket.

import type { Bets, PhotoMode } from './game';
import type { Runner } from './lineup';

export type Phase =
  | 'lobby'     // waiting for players; host picks the number of rounds
  | 'betting'   // players place and lock in bets
  | 'review'    // bets are final; everyone sees what they'd win; host picks race mode
  | 'racing'    // digital dice race, or a manual real-life race
  | 'results'   // winner paid out; leaderboard
  | 'finished'; // all rounds played

export type RaceMode = 'digital' | 'manual';

export interface PublicPlayer {
  id: string;
  name: string;
  balance: number;
  connected: boolean;
  locked: boolean;
  /** Is this player in the current round (false if they joined after betting closed)? */
  playing: boolean;
  /** Total they've staked this round (shown to all once betting closes). */
  staked: number | null;
  /** Their bets, visible to everyone once betting closes; to yourself always. */
  bets: Bets | null;
  /** Net result per finished round (null where they sat a round out). */
  history: (number | null)[];
  /** Profile photo version (bumped on each upload), or null for none. */
  avatar: number | null;
  /** What they had to bet with when this round's betting opened. */
  budget: number;
}

/** A photo finish: horses level at the line, settled one die at a time. */
export interface PhotoFinish {
  /** The horses in it, 1..6. */
  horses: number[];
  /** Each single die rolled so far; the last decides it once it shows a contender. */
  rolls: number[];
}

/** A chat message in the lobby. */
export interface ChatMsg {
  id: number;
  /** The player who sent it. */
  from: string;
  text: string;
  /** When it was sent (ms since the epoch). */
  at: number;
}

/** What happened in one finished round, kept for the end-of-game recap. */
export interface RoundLog {
  round: number;
  /** Winning horse, 1..6. */
  winner: number;
  mode: RaceMode;
  /** Dice rolls it took (digital races). */
  rolls: number;
  pool: number;
  /** Pool ÷ money on the winner; 0 if nobody backed it. */
  winOdds: number;
  /** Per player who played: [total staked, staked on the winner]. */
  stakes: Record<string, [number, number]>;
}

export interface PublicState {
  code: string;
  hostId: string;
  phase: Phase;
  rounds: number;
  /** What every player starts the game with. */
  startBalance: number;
  /** Game mode: photo finishes by chance, at least one in the game, or every round. */
  photoMode: PhotoMode;
  /** 1-based; 0 before the game starts. */
  round: number;
  players: PublicPlayer[];
  /** Total on each horse this round; null while betting (odds stay secret until everyone locks in). */
  totals: number[] | null;
  mode: RaceMode | null;
  positions: number[];
  lastRoll: number[] | null;
  rollCount: number;
  /** Set once leaders reach the line level; then each roll is a single die. */
  photo: PhotoFinish | null;
  /** Manual race: the host pressed Finish and is picking the winner. */
  manualFinished: boolean;
  /** Winning horse, 1..6. */
  winner: number | null;
  /** Every finished round so far. */
  log: RoundLog[];
  /** Is the host's big screen connected? (The host runs the game but doesn't play.) */
  hostConnected: boolean;
  /** This round's runners: animals, jockeys' outfits and fun facts (null before the first round). */
  lineup: Runner[] | null;
  /** The latest chat messages, oldest first. */
  chat: ChatMsg[];
}

export type ClientMsg =
  | { t: 'hello'; playerId: string; name: string }
  /** Change your display name (until the game starts). */
  | { t: 'rename'; name: string }
  | { t: 'config'; rounds?: number; startBalance?: number; photoMode?: PhotoMode }
  | { t: 'start' }
  | { t: 'bets'; bets: Bets }
  /** Lock in; `bets` (what's on screen) are checked and saved in the same step. */
  | { t: 'lock'; bets?: Bets }
  | { t: 'unlock' }
  | { t: 'closeBetting' }
  | { t: 'race'; mode: RaceMode }
  /** Roll the dice, or move by `dice` the host rolled for real (three, or one in a photo finish). */
  | { t: 'roll'; dice?: number[] }
  | { t: 'finish' }
  | { t: 'winner'; horse: number }
  | { t: 'next' }
  | { t: 'playAgain' }
  /** Say something in the lobby chat. */
  | { t: 'chat'; text: string }
  /** A profile photo as a JPEG data URL (the browser crops and shrinks it first). */
  | { t: 'avatar'; data: string };

export type ServerMsg =
  | { t: 'state'; you: string; state: PublicState }
  | { t: 'error'; message: string; fatal?: boolean };

export const MAX_ROUNDS = 50;
/** Longest chat message, and how many the lobby keeps. */
export const MAX_CHAT = 120;
export const CHAT_KEEP = 40;
/** Limits on the starting budget the host can pick (whole dollars). */
export const MIN_BUDGET = 1;
export const MAX_BUDGET = 1_000_000;
/** Quick picks for the starting budget. */
export const BUDGET_PRESETS = [20, 50, 100, 250, 500, 1000];
/** Largest accepted photo, as a data URL (about 110 KB of JPEG). */
export const MAX_AVATAR_CHARS = 150_000;
/**
 * Each device keeps a secret id (in localStorage) and sends it only in its
 * `hello`. Everyone else sees the public id derived from it, so knowing a
 * public id (from the shared state, chat, or an avatar URL) is not enough to
 * reconnect as that player or as the host.
 */
const PUBLIC_ID_PREFIX = 'p_';
export const isPublicId = (id: string) => /^p_[0-9a-f]{32}$/.test(id);
export async function publicId(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`horse-racing:player:${secret}`));
  const hex = Array.from(new Uint8Array(digest).slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
  return PUBLIC_ID_PREFIX + hex;
}
/** Secrets are client-generated UUIDs; refuse anything short enough to guess. */
export const MIN_SECRET_LENGTH = 16;

export const avatarUrl = (code: string, playerId: string, version: number) =>
  `/api/rooms/${code}/avatars/${encodeURIComponent(playerId)}?v=${version}`;
export const MAX_PLAYERS = 30;
export const MAX_NAME = 20;
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O
export const CODE_LENGTH = 4;
export const isRoomCode = (s: string): boolean =>
  new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`).test(s);
