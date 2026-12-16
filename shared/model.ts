export type Role = 'admin' | 'host' | 'tv' | 'captain' | 'spectator';
export type Mode = 'live' | 'rehearsal';
export type Ability = 'double' | 'second' | 'joker';
export type Phase = 'intro' | 'lobby' | 'rules' | 'countdown' | 'round-intro' | 'question-ready' | 'playing' | 'buzz-open' | 'answering' | 'correct' | 'wrong' | 'reveal' | 'question-results' | 'round-results' | 'break' | 'final-countdown' | 'nominations' | 'podium-third' | 'podium-second' | 'winner' | 'results' | 'paused' | 'technical-pause';
export type QuestionKind = 'song' | 'film' | 'quote' | 'speed' | 'sound' | 'cartoon' | 'game' | 'instrumental' | 'voice';
export interface Actor { id: string; role: Role; teamId?: string; name: string }
export interface Question {
  id: string; kind: QuestionKind; label: string; answer: string; alternatives: string[];
  joker: string; phrase?: string; mediaId: string | null; start: number; durations: number[];
  playbackRate: number; volume: number; enabled: boolean; reserve?: boolean;
  goldenEligible: boolean; difficulty: 'easy' | 'medium' | 'hard'; source?: string;
  pointsByHint?: number[]; revealAnimation?: 'ribbon' | 'burst' | 'flip';
  image?: string;
}
export interface Round {
  id: string; title: string; subtitle: string; description: string;
  instructions: string[]; hostNotes: string; multiplier: number; questions: Question[];
  introSeconds?: number; transition?: 'ribbon' | 'cut' | 'sweep';
}
export interface ShowSettings {
  answerSeconds: number; countdownSeconds: number; breakSeconds: number; revealSeconds: number;
  autopilot: boolean; lowGraphics: boolean; motion: number; abilities: boolean; golden: boolean;
  musicVolume: number; effectsVolume: number; ambienceVolume: number; transitionsVolume: number;
  finaleVolume: number; durationMinutes: number; holidayActions: string[]; hotkeys: Record<string, string>;
  teamPaced?: boolean;
  answerMode?: 'automatic' | 'host';
}
export interface Scenario {
  schemaVersion: 1; title: string; date: string; rounds: Round[]; reserves: Question[];
  tieBreakers: Question[]; settings: ShowSettings;
}
export interface Member { id: string; name: string; role: 'captain' | 'spectator'; connected: boolean }
export interface Team {
  id: string; name: string; color: string; emblem: string; avatarId?: string;
  score: number; members: Member[]; captainId: string | null; ready: boolean;
  abilities: Record<Ability, boolean>; doubleArmed: boolean; secondArmed: boolean;
  jokerUsedOn: string | null; correctAnswers: number; fastestBuzz: number | null;
  roundScores: Record<string, number>;
  wrongAnswers?: number;
}
export interface AuditEvent {
  id: string; at: number; type: string; text: string; teamId?: string; delta?: number;
  roundId?: string; questionId?: string; reaction?: string;
}
export interface Achievement { id: string; title: string; description: string; teamId: string }
export type TeamDecision = 'more' | 'pass';
export interface AnswerReceipt {
  decision?: TeamDecision;
  answerId?: string; text: string; receivedAt: number; elapsedMs: number; order: number;
  correct: boolean; hintIndex: number;
}
export interface AnswerResult extends AnswerReceipt {
  teamId: string; correct: boolean; points: number; rank?: number;
}
/** Private authoritative submission. Never spread this into an audience view. */
export interface AnswerSubmission extends AnswerResult {
  questionId: string; basePoints: number; doubled?: boolean; wrongAttempts?: number; awarded?: boolean;
}
export interface AnswerStatus {
  waitingForHint?: string[]; passedTeamIds?: string[];
  questionId: string; hintIndex: number; open: boolean; eligibleTeamIds: string[]; submittedTeamIds: string[];
  ownAnswer?: AnswerReceipt; ownAttemptHistory?: AnswerReceipt[]; results?: AnswerResult[];
}
export interface GameState {
  id: string; mode: Mode; revision: number; phase: Phase; resumePhase: Phase | null;
  roundIndex: number; questionIndex: number; hintIndex: number; teams: Team[];
  capturedTeamId: string | null; blockedTeamIds: string[]; resolved: boolean;
  audioReady: boolean; audioCueId: string | null; audioStartedAt: number | null;
  audioEndedAt?: number | null;
  deadline: number | null; goldenQuestionId: string | null; tieBreakerIndex: number | null;
  tiedTeamIds: string[]; events: AuditEvent[]; achievements: Achievement[];
  holidayAction: string | null; startedAt: number | null; settings: ShowSettings;
  winnerIds: string[]; lastCorrectTeamId: string | null; questionScores: Record<string, string>;
  questionStartScores?: Record<string, number>;
  answerOpenedAt?: number | null; answerPausedAt?: number | null; answerHintIndex?: number;
  answerEligibleTeamIds?: string[]; answerSubmissions?: AnswerSubmission[];
  automaticScores?: Record<string, AnswerSubmission[]>;
}
export interface AudioCue {
  id: string; mediaId: string | null; start: number; duration: number;
  playbackRate: number; volume: number; testFrequency?: number; answerReveal?: boolean;
}
export interface PublicQuestion {
  id: string; kind: QuestionKind; label: string; words: string[]; quoteContext?: string; duration: number;
  points: number; answer?: string; mediaReady: boolean; cue?: AudioCue;
  durations?: number[];
  revealAnimation?: 'ribbon' | 'burst' | 'flip';
  image?: string;
}
export interface PublicRound {
  id: string; title: string; subtitle: string; description: string;
  instructions: string[]; multiplier: number; number: number; total: number;
  questionCount: number;
  introSeconds?: number; transition?: 'ribbon' | 'cut' | 'sweep';
}
export interface ServerHealth {
  virtualTV?: boolean;
  online: boolean; tvConnected: boolean; tvAudioReady: boolean; hostCount: number;
  captainCount: number; serverTime: number; serverUrl?: string; joinCode?: string;
  missingMedia: number; readyQuestions: number; totalQuestions: number;
}
export interface GameView extends Omit<GameState, 'questionScores' | 'goldenQuestionId' | 'answerOpenedAt' | 'answerPausedAt' | 'answerHintIndex' | 'answerEligibleTeamIds' | 'answerSubmissions' | 'automaticScores'> {
  round: PublicRound | null; question: PublicQuestion | null; progress: { current: number; total: number };
  golden: boolean; jokerHint?: string; health: ServerHealth;
  privateQuestion?: Question | null; nextQuestion?: Question | null; scenario?: Scenario;
  answerStatus?: AnswerStatus;
}
export type CommandType = 'start' | 'next' | 'skipIntro' | 'ready' | 'play' | 'audioClaim' | 'audioReady' | 'audioEnded' | 'buzz' | 'answer' | 'submitAnswer' | 'hint' | 'reveal' | 'pause' | 'resume' | 'skip' | 'replay' | 'undo' | 'adjustScore' | 'ability' | 'setTeam' | 'assignCaptain' | 'special' | 'scene' | 'autopilot' | 'reset' | 'finale' | 'reaction' | 'setSettings' | 'tick';
export interface GameCommand {
  decision?: TeamDecision;
  type: CommandType; cueId?: string; teamId?: string; correct?: boolean; delta?: number; ability?: Ability;
  name?: string; color?: string; emblem?: string; avatarId?: string; memberId?: string;
  clearPlayers?: boolean; ready?: boolean; phase?: Phase; enabled?: boolean; reaction?: string; settings?: Partial<ShowSettings>;
  questionId?: string; answerId?: string; text?: string; hintIndex?: number;
}
export interface CommandEnvelope { id: string; expectedRevision?: number; command: GameCommand }
export interface CommandResult { ok: boolean; error?: string; code?: string; view?: GameView; duplicate?: boolean }
export interface AuthSession { token: string; actor: Actor; gameId: string; expiresAt: number }
export interface MediaRecord {
  id: string; name: string; mime: string; bytes: number; kind: 'audio' | 'image' | 'video';
  duration: number | null; peaks: number[]; createdAt: number; valid: boolean;
}
export interface ConnectionState { revoked?: boolean; status: 'connecting' | 'online' | 'offline' | 'rehearsal'; error: string | null }
export interface ShowClient {
  getView(): GameView | null; getActor(): Actor | null; getConnection(): ConnectionState;
  subscribe(listener: () => void): () => void;
  command(command: GameCommand): Promise<CommandResult>;
  request<T>(path: string, init?: RequestInit): Promise<T>;
  mediaUrl(id: string): string; getToken(): string | null; getServerUrl(): string;
  disconnect(): void;
}
