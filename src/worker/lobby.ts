// One Durable Object per lobby (keyed by room code). It holds the whole game
// and is the only place rules are enforced; browsers just send intents and
// render the state broadcast back. Uses the WebSocket Hibernation API, so an
// idle lobby costs nothing; state is persisted after every change.

import { DurableObject } from 'cloudflare:workers';
import {
  applyRoll, cents, emptyBets, HORSES, horseTotals, net, photoContenders, photoWinner, PHOTO_MODES, raceWinner, rollDice, rollDie, rollForPhotoFinish, START_BALANCE,
  steerToPhoto, sum, tidy, validateBets, validateDice, DICE_PER_ROLL, type Bets, type PhotoMode,
} from '../shared/game';
import { makeLineup, type Runner } from '../shared/lineup';
import {
  CHAT_KEEP, MAX_AVATAR_CHARS, MAX_CHAT, MAX_BUDGET, MAX_NAME, MAX_PLAYERS, MAX_ROUNDS, MIN_BUDGET, MIN_SECRET_LENGTH,
  isPublicId, publicId,
  type ChatMsg, type ClientMsg, type Phase, type PhotoFinish, type PublicState, type RaceMode, type RoundLog, type ServerMsg,
} from '../shared/protocol';

interface Player {
  id: string;
  name: string;
  balance: number;
  bets: Bets;
  locked: boolean;
  playing: boolean;
  history: (number | null)[];
  avatar?: number;
  /** Balance when this round's betting opened. */
  budget?: number;
}

interface State {
  code: string;
  hostId: string;
  phase: Phase;
  rounds: number;
  /** What every player starts with (START_BALANCE if never set). */
  startBalance?: number;
  /** Game mode: how often the dice are quietly steered so a digital race ends in a photo finish. */
  photoMode?: PhotoMode;
  /** The setting before photoMode, still in lobbies saved by older versions. */
  photoEveryRound?: boolean;
  /** There has been a photo finish this game. */
  hadPhoto?: boolean;
  /** This race is being steered to a photo finish (never sent to browsers). */
  steered?: boolean;
  round: number;
  players: Player[];
  mode: RaceMode | null;
  positions: number[];
  lastRoll: number[] | null;
  rollCount: number;
  photo?: PhotoFinish | null;
  manualFinished: boolean;
  winner: number | null; // 1..6
  log?: RoundLog[];
  /** This round's runners (animals, outfits, fun facts). */
  lineup?: Runner[];
  chat?: ChatMsg[];
  chatSeq?: number;
}

interface Attachment { playerId: string | null }

/** Lobbies are wiped after this long with no activity. */
const IDLE_MS = 24 * 60 * 60 * 1000;
const BROKE = 0.01;

const photoMode = (s: State): PhotoMode => s.photoMode ?? (s.photoEveryRound ? 'every' : 'chance');

class GameError extends Error {}
const fail = (message: string): never => { throw new GameError(message); };

export class Lobby extends DurableObject<Env> {
  private state: State | null = null;
  /** A photo from the message being handled, written by save(). */
  private pendingAvatar: { id: string; bytes: Uint8Array } | null = null;
  /** When each player last chatted (to slow down floods; not saved). */
  private lastChat = new Map<string, number>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.state = (await ctx.storage.get<State>('state')) ?? null;
    });
  }

  // ---- RPC from the Worker ----------------------------------------------

  async create(code: string, hostId: string): Promise<boolean> {
    if (this.state) return false;
    this.state = {
      code, hostId, phase: 'lobby', rounds: 6, round: 0, players: [],
      mode: null, positions: Array(HORSES).fill(0), lastRoll: null, rollCount: 0,
      manualFinished: false, winner: null,
    };
    await this.save();
    return true;
  }

  async exists(): Promise<boolean> {
    return this.state !== null;
  }

  /** A player's profile photo (JPEG bytes), or null. */
  async avatar(playerId: string): Promise<ArrayBuffer | null> {
    if (!this.state?.players.some((p) => p.id === playerId)) return null;
    const bytes = await this.ctx.storage.get<Uint8Array>(`avatar:${playerId}`);
    return bytes ? (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer) : null;
  }

  async fetch(): Promise<Response> {
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ playerId: null } satisfies Attachment);
    if (!this.state) {
      this.send(server, { t: 'error', message: 'That lobby does not exist (or has expired).', fatal: true });
      server.close(4404, 'No such lobby');
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  async alarm(): Promise<void> {
    for (const ws of this.ctx.getWebSockets()) ws.close(4410, 'Lobby expired');
    await this.ctx.storage.deleteAll();
    this.state = null;
  }

  // ---- WebSocket handlers -----------------------------------------------

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const s = this.state;
    if (!s) return;
    let msg: ClientMsg;
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw));
    } catch {
      return;
    }
    try {
      const att = ws.deserializeAttachment() as Attachment;
      if (msg.t === 'hello') {
        const playerId = await this.hello(s, msg.playerId, msg.name);
        ws.serializeAttachment({ playerId } satisfies Attachment);
      } else {
        // The host is the shared big screen, not a player.
        const isHost = !!att.playerId && att.playerId === s.hostId;
        const me = isHost ? null : s.players.find((p) => p.id === att.playerId) ?? fail('Join the lobby first.');
        this.act(s, me, isHost, msg);
      }
      await this.save();
      this.broadcast();
    } catch (e) {
      if (e instanceof GameError) this.send(ws, { t: 'error', message: e.message });
      else throw e;
    }
  }

  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    try { ws.close(code === 1005 ? 1000 : code, 'Closing'); } catch { /* already closed */ }
    this.broadcast(ws);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    this.broadcast(ws);
  }

  // ---- Game rules -------------------------------------------------------

  private async hello(s: State, secret: unknown, rawName: unknown): Promise<string> {
    if (typeof secret !== 'string' || secret.length < MIN_SECRET_LENGTH || secret.length > 64) fail('Bad player id.');
    // The client sends its secret id; everyone (including the client itself, via `you`) sees
    // only the public id derived from it. Lobbies created before this change stored the raw
    // ids, so they keep the old behaviour until they expire.
    const legacy = !isPublicId(s.hostId);
    const id = legacy ? (secret as string) : await publicId(secret as string);
    if (id === s.hostId) return id; // the host screen: watches and runs the game, never bets
    const existing = s.players.find((p) => p.id === id);
    if (existing) return id; // rejoining (refresh, new tab, dropped connection)

    const name = this.cleanName(s, rawName, id);
    if (s.players.length >= MAX_PLAYERS) fail('This lobby is full.');

    // Joining mid-game: you start with $100 and sit out any round whose
    // betting has already closed.
    const playing = s.phase === 'lobby' || s.phase === 'betting';
    const roundsDone = s.players[0]?.history.length ?? 0;
    s.players.push({
      id, name, balance: s.startBalance ?? START_BALANCE, bets: emptyBets(), locked: !playing, playing,
      history: Array(roundsDone).fill(null),
    });
    return id;
  }

  /** A tidy display name nobody else in the lobby is using. */
  private cleanName(s: State, rawName: unknown, id: string): string {
    const name = typeof rawName === 'string' ? rawName.trim().replace(/\s+/g, ' ').slice(0, MAX_NAME) : '';
    if (!name) fail('Pick a display name.');
    if (s.players.some((p) => p.id !== id && p.name.toLowerCase() === name.toLowerCase())) fail(`"${name}" is taken in this lobby.`);
    return name;
  }

  private act(s: State, player: Player | null, isHost: boolean, msg: ClientMsg): void {
    const me = player ?? ({} as Player); // only read after self() below
    const self = () => { if (!player) fail("The host screen doesn't bet."); };
    const host = () => { if (!isHost) fail('Only the host can do that.'); };
    const phase = (...ok: Phase[]) => { if (!ok.includes(s.phase)) fail('Not right now.'); };

    switch (msg.t) {
      case 'config': {
        host(); phase('lobby');
        if (msg.rounds !== undefined) {
          const n = Math.floor(Number(msg.rounds));
          if (!(n >= 1 && n <= MAX_ROUNDS)) fail(`Rounds must be 1-${MAX_ROUNDS}.`);
          s.rounds = n;
        }
        if (msg.photoMode !== undefined) {
          if (!PHOTO_MODES.includes(msg.photoMode)) fail('Pick a photo finish setting.');
          s.photoMode = msg.photoMode;
        }
        if (msg.startBalance !== undefined) {
          const b = Math.floor(Number(msg.startBalance));
          if (!(b >= MIN_BUDGET && b <= MAX_BUDGET)) fail(`The starting budget must be $${MIN_BUDGET}-$${MAX_BUDGET.toLocaleString('en-US')}.`);
          s.startBalance = b;
          // Nobody has bet yet: everyone in the lobby starts with the new amount.
          for (const p of s.players) p.balance = b;
        }
        return;
      }
      case 'rename':
        self();
        if (s.phase !== 'lobby') fail('Names are fixed once the game has started.');
        me.name = this.cleanName(s, msg.name, me.id);
        return;

      case 'start':
        host(); phase('lobby');
        if (!s.players.length) fail('Wait for at least one player to join.');
        s.round = 1;
        s.hadPhoto = false;
        return this.beginRound(s);

      case 'bets': {
        self(); phase('betting');
        if (!me.playing) fail("You're sitting this round out.");
        if (me.locked) fail('Your bets are locked in. Unlock to change them.');
        const bets = validateBets(msg.bets, me.balance);
        if (typeof bets === 'string') fail(bets);
        me.bets = bets as Bets;
        return;
      }
      case 'lock': {
        self(); phase('betting');
        if (!me.playing) fail("You're sitting this round out.");
        // Lock exactly what the player sees: if those bets aren't valid, stay unlocked.
        if (msg.bets !== undefined) {
          const bets = validateBets(msg.bets, me.balance);
          if (typeof bets === 'string') fail(bets);
          me.bets = bets as Bets;
        }
        me.locked = true;
        return this.checkAllLocked(s);
      }

      case 'unlock':
        self(); phase('betting');
        if (me.playing && me.balance >= BROKE) me.locked = false;
        return;

      case 'closeBetting':
        host(); phase('betting');
        for (const p of s.players) p.locked = true;
        return this.checkAllLocked(s);

      case 'race':
        host(); phase('review');
        if (msg.mode !== 'digital' && msg.mode !== 'manual') fail('Pick digital or manual.');
        s.mode = msg.mode;
        s.steered = s.mode === 'digital' && steerToPhoto(photoMode(s), !!s.hadPhoto, s.rounds - s.round + 1);
        s.phase = 'racing';
        return;

      case 'roll': {
        host(); phase('racing');
        if (s.mode !== 'digital') fail('This is a manual race.');
        // Dice rolled for real and entered by the host, or null for the lobby to roll.
        const entered = msg.dice === undefined ? null : validateDice(msg.dice, s.photo ? 1 : DICE_PER_ROLL);
        if (typeof entered === 'string') return fail(entered);
        s.rollCount += 1;
        if (s.photo) {
          // Photo finish: one die; it counts only if it shows a horse in the photo.
          const die = entered?.[0] ?? rollDie();
          s.photo.rolls.push(die);
          s.lastRoll = [die];
          const w = photoWinner(s.photo.horses, die);
          if (w !== null) this.settle(s, w - 1);
          return;
        }
        const dice = entered ?? (s.steered ? rollForPhotoFinish(s.positions) : rollDice());
        s.positions = applyRoll(s.positions, dice);
        s.lastRoll = dice;
        const w = raceWinner(s.positions);
        if (w !== null) return this.settle(s, w);
        const tied = photoContenders(s.positions);
        if (tied) {
          s.photo = { horses: tied, rolls: [] };
          s.hadPhoto = true;
        }
        return;
      }
      case 'finish':
        host(); phase('racing');
        if (s.mode !== 'manual') fail('This is a digital race.');
        s.manualFinished = true;
        return;

      case 'winner': {
        host(); phase('racing');
        if (s.mode !== 'manual' || !s.manualFinished) fail('Press Finish first.');
        const h = Math.floor(Number(msg.horse));
        if (!(h >= 1 && h <= HORSES)) fail('Pick a horse 1-6.');
        return this.settle(s, h - 1);
      }
      case 'next':
        host(); phase('results');
        if (s.round >= s.rounds) { s.phase = 'finished'; return; }
        s.round += 1;
        return this.beginRound(s);

      case 'playAgain':
        host(); phase('finished');
        for (const p of s.players) Object.assign(p, { balance: s.startBalance ?? START_BALANCE, history: [], bets: emptyBets() });
        s.phase = 'lobby';
        s.round = 0;
        s.log = [];
        return;

      case 'chat': {
        self();
        const text = typeof msg.text === 'string' ? msg.text.replace(/\s+/g, ' ').trim().slice(0, MAX_CHAT) : '';
        if (!text) fail('Type a message first.');
        const now = Date.now();
        if (now - (this.lastChat.get(me.id) ?? 0) < 800) fail('Slow down a little!');
        this.lastChat.set(me.id, now);
        s.chatSeq = (s.chatSeq ?? 0) + 1;
        s.chat = [...(s.chat ?? []), { id: s.chatSeq, from: me.id, text, at: now }].slice(-CHAT_KEEP);
        return;
      }
      case 'avatar': {
        self();
        const prefix = 'data:image/jpeg;base64,';
        if (typeof msg.data !== 'string' || !msg.data.startsWith(prefix) || msg.data.length > MAX_AVATAR_CHARS) {
          fail('That photo could not be used. Try another.');
        }
        let bytes: Uint8Array;
        try {
          bytes = Uint8Array.from(atob(msg.data.slice(prefix.length)), (c) => c.charCodeAt(0));
        } catch {
          return fail('That photo could not be used. Try another.');
        }
        if (bytes[0] !== 0xff || bytes[1] !== 0xd8) fail('That photo could not be used. Try another.'); // JPEG magic
        this.pendingAvatar = { id: me.id, bytes };
        me.avatar = (me.avatar ?? 0) + 1;
        return;
      }
      default:
        fail('Unknown action.');
    }
  }

  private beginRound(s: State): void {
    s.phase = 'betting';
    s.lineup = makeLineup();
    s.mode = null;
    s.positions = Array(HORSES).fill(0);
    s.lastRoll = null;
    s.rollCount = 0;
    s.photo = null;
    s.manualFinished = false;
    s.winner = null;
    for (const p of s.players) {
      p.bets = emptyBets();
      p.playing = true;
      p.budget = p.balance;
      p.locked = p.balance < BROKE; // nothing left to bet
    }
    this.checkAllLocked(s);
  }

  private checkAllLocked(s: State): void {
    if (s.phase === 'betting' && s.players.filter((p) => p.playing).every((p) => p.locked)) s.phase = 'review';
  }

  /** Pay out the round, exactly as the spreadsheet does. `w` is 0..5. */
  private settle(s: State, w: number): void {
    const allBets = s.players.filter((p) => p.playing).map((p) => p.bets);
    for (const p of s.players) {
      if (!p.playing) { p.history.push(null); continue; }
      // Whole cents, so a balance shown as $94.67 really is $94.67 (and can all go on one horse).
      const n = cents(net(p.bets, allBets, w));
      p.balance = cents(p.balance + n);
      p.history.push(n);
    }
    const playing = s.players.filter((p) => p.playing);
    const pool = sum(allBets.map(sum));
    const onWinner = sum(allBets.map((b) => b[w]));
    (s.log ??= []).push({
      round: s.round, winner: w + 1, mode: s.mode ?? 'manual', rolls: s.rollCount, pool: tidy(pool),
      winOdds: onWinner > 0 ? tidy(pool / onWinner) : 0,
      stakes: Object.fromEntries(playing.map((p) => [p.id, [tidy(sum(p.bets)), p.bets[w]]])),
    });
    s.winner = w + 1;
    s.phase = 'results';
  }

  // ---- Plumbing ---------------------------------------------------------

  private async save(): Promise<void> {
    if (!this.state) return;
    if (this.pendingAvatar) {
      await this.ctx.storage.put(`avatar:${this.pendingAvatar.id}`, this.pendingAvatar.bytes);
      this.pendingAvatar = null;
    }
    await this.ctx.storage.put('state', this.state);
    await this.ctx.storage.setAlarm(Date.now() + IDLE_MS);
  }

  private view(s: State, you: string | null, online: Set<string>): PublicState {
    const open = s.phase === 'lobby' || s.phase === 'betting';
    return {
      code: s.code, hostId: s.hostId, phase: s.phase, rounds: s.rounds, startBalance: s.startBalance ?? START_BALANCE, photoMode: photoMode(s), round: s.round,
      players: s.players.map((p) => {
        const visible = p.id === you || !open;
        return {
          id: p.id, name: p.name, balance: p.balance, connected: online.has(p.id), avatar: p.avatar ?? null,
          locked: p.locked, playing: p.playing, history: p.history, budget: p.budget ?? p.balance,
          bets: visible ? p.bets : null, staked: visible ? sum(p.bets) : null,
        };
      }),
      // Odds stay secret while betting: withheld from the wire, not just the screen.
      totals: s.phase === 'betting' ? null : horseTotals(s.players.filter((p) => p.playing).map((p) => p.bets)),
      mode: s.mode, positions: s.positions, lastRoll: s.lastRoll, rollCount: s.rollCount, photo: s.photo ?? null,
      manualFinished: s.manualFinished, winner: s.winner, log: s.log ?? [], hostConnected: online.has(s.hostId), lineup: s.lineup ?? null, chat: s.chat ?? [],
    };
  }

  private broadcast(exclude?: WebSocket): void {
    const s = this.state;
    if (!s) return;
    const sockets = this.ctx.getWebSockets().filter((ws) => ws !== exclude);
    const ids = sockets.map((ws) => (ws.deserializeAttachment() as Attachment | null)?.playerId ?? null);
    const online = new Set(ids.filter((x): x is string => !!x));
    sockets.forEach((ws, i) => {
      const you = ids[i];
      if (you) this.send(ws, { t: 'state', you, state: this.view(s, you, online) });
    });
  }

  private send(ws: WebSocket, msg: ServerMsg): void {
    try { ws.send(JSON.stringify(msg)); } catch { /* socket gone */ }
  }
}
