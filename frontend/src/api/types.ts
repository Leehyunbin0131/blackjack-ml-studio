// Verbatim mirror of blueprint §3 REST API contract with §8 (3-class + dynamic betting) taking precedence.
// snake_case on both sides — no mapping layer.

export type ErrorCode =
  | "VALIDATION_ERROR"
  | "SESSION_NOT_FOUND"
  | "INVALID_ACTION"
  | "INVALID_BET"
  | "JOB_RUNNING"
  | "JOB_NOT_FOUND"
  | "BUNDLE_NOT_READY"
  | "MODEL_UNAVAILABLE"
  | "INTERNAL_ERROR";

export interface ApiErrorBody {
  error: { code: ErrorCode; message: string /* Korean */; details?: unknown };
}

// ---------- 3.1 Shared ----------
export type ModelId = "random" | "simple17" | "optimal" | "logistic" | "knn" | "svc" | "rf" | "qlearning" | "mlp";
export type Action = "stand" | "hit" | "double"; // §8.1: 0=stand, 1=hit, 2=double
export type BetPolicy = "flat" | "ml_kelly" | "q_bet";
export type BetMultiplier = 1 | 2 | 4 | 8;

export interface SystemInfo {
  python: string;
  sklearn: string;
  torch: string | null;
  cuda_available: boolean;
  cuda_device_name: string | null;
  cuda_version: string | null;
}

export interface DeviceInfo {
  requested: "auto" | "cuda" | "cpu";
  device: "cuda" | "cpu";
  device_name: string;
  torch_version: string;
  cuda_version: string | null;
  fallback_reason: string | null;
  train_seconds: number;
  infer_device: "cpu";
}

export interface StrategyGrid {
  rows: number[];
  action: Action[][];
  p_stand: number[][];
  p_hit: number[][];
  p_double: number[][];
}

export interface EvCell {
  ev_stand: number;
  ev_hit: number;
  ev_double: number;
}

export interface StrategyMap {
  model_id: ModelId;
  cols: number[]; // 2..11
  hard: StrategyGrid; // rows 4..20
  soft: StrategyGrid; // rows 12..20
  ev?: { hard: EvCell[][]; soft: EvCell[][] }; // optimal only
  agreement_with_optimal: number;
}

// ---------- 3.2 System & models ----------
export interface HealthResponse {
  status: "ok";
  bundle_version: string | null;
  system: SystemInfo;
}

export interface ModelInfo {
  id: ModelId;
  name_ko: string;
  kind: "baseline" | "oracle" | "sklearn" | "rl" | "torch";
  available: boolean;
  test_accuracy: number | null;
  agreement_with_optimal: number | null;
  color: string;
}

export interface ModelsInfo {
  bundle_version: string | null;
  trained_at: string | null;
  device: DeviceInfo | null;
  system: SystemInfo;
  models: ModelInfo[]; // always all 9, in ModelId order
}

// ---------- 3.3 Pipeline & jobs ----------
export interface PipelineParams {
  seed: number;
  n_hands: number;
  behavior_epsilon: number;
  missing_rate: number;
  dealer_rollouts: number;
  test_size: number;
  scaler: "standard" | "minmax" | "robust";
  logreg_C: number;
  knn_k: number;
  svc_C: number;
  svc_gamma: "scale" | number;
  svc_max_samples: number;
  rf_n_estimators: number;
  rf_max_depth: number | null;
  q_episodes: number;
  q_alpha: number;
  q_epsilon: number;
  mlp_epochs: number;
  mlp_hidden: number;
  mlp_lr: number;
  mlp_batch: number;
  device: "auto" | "cuda" | "cpu";
}

export interface ParamBounds {
  min?: number;
  max?: number;
  step?: number;
  options?: (string | number)[];
}

export interface PipelineDefaults {
  defaults: PipelineParams;
  bounds: Record<keyof PipelineParams, ParamBounds>;
}

export type StageId =
  | "optimal"
  | "generate"
  | "preprocess"
  | "scaling"
  | "pca"
  | "regression"
  | "classifiers"
  | "qlearning"
  | "mlp"
  | "betting"
  | "evaluate"
  | "deploy";

export type JobState = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export interface JobStage {
  id: StageId | "arena";
  label_ko: string;
  state: "pending" | "running" | "done" | "failed" | "skipped";
  seconds: number | null;
  progress: number;
}

export interface JobLog {
  seq: number;
  t: string; // ISO
  level: "info" | "warn" | "error";
  msg: string; // Korean
}

export interface JobStatus {
  job_id: string;
  kind: "pipeline" | "arena";
  state: JobState;
  progress: number; // 0..1
  stage: StageId | "arena" | null;
  stage_label_ko: string | null;
  stages: JobStage[];
  logs: JobLog[];
  log_next: number;
  started_at: string | null;
  finished_at: string | null;
  error: string | null;
  params: PipelineParams | ArenaParams;
  /** Only on POST /jobs/{id}/cancel: false once deployment is committing or the job already ended. */
  cancel_accepted?: boolean;
  already_committing?: boolean;
  partial: ArenaResult | null;
  result: PipelineSummary | ArenaResult | null;
}

export interface PipelineSummary {
  bundle_version: string;
  total_seconds: number;
  device: DeviceInfo;
  headline: { model_id: ModelId; accuracy: number; agreement_with_optimal: number }[];
}

export interface PerClassMetrics {
  precision: number;
  recall: number;
  f1: number;
  support: number;
}

export interface ClassifierReport {
  model_id: ModelId;
  name_ko: string;
  train_samples: number;
  train_accuracy: number;
  accuracy: number;
  precision: number;
  recall: number;
  f1: number;
  precision_macro: number;
  recall_macro: number;
  recall_micro: number;
  recall_weighted: number;
  f1_macro: number;
  f1_weighted: number;
  confusion: number[][]; // 3×3 rows true [stand,hit,double], cols pred
  confusion_normalized: number[][];
  confusion_labels: Action[]; // ["stand","hit","double"]
  per_class: Record<Action, PerClassMetrics>;
  fit_seconds: number;
  predict_ms_per_1k: number;
  agreement_with_optimal: number;
}

export interface BettingReport {
  multipliers: [1, 2, 4, 8];
  ridge_coef: { true_count: number; decks_remaining: number; penetration: number; intercept: number };
  blend_weight: number;
  slope_se: number;
  prior_slope: number;
  q_bet_hands: number;
  q_values: number[][];
  tc_edge_curve: {
    tc_bucket: number;
    n_hands: number;
    mean_ev: number | null; // null when the bucket has no held-out hands
    win_rate: number | null;
    predicted_edge: number;
    ml_kelly_mult: BetMultiplier;
    q_bet_mult: BetMultiplier;
  }[];
  backtest: {
    flat_ev_per_hand: number;
    ml_kelly_ev_per_hand: number;
    q_bet_ev_per_hand: number;
    flat_roi: number;
    ml_kelly_roi: number;
    q_bet_roi: number;
    ml_kelly_avg_mult: number;
    q_bet_avg_mult: number;
    n_test_hands: number;
  };
}

export type ScalerName = "standard" | "minmax" | "robust";

export interface PipelineReport {
  schema_version?: number;
  bundle_version: string;
  trained_at: string;
  params: PipelineParams;
  durations: Partial<Record<StageId, number>>;
  dataset: {
    n_rows: number;
    n_hands: number;
    n_train: number;
    n_test: number;
    split: "shoe_id" | "hand_id";
    n_train_shoes?: number;
    n_test_shoes?: number;
    csv_path: string;
    columns: { name: string; dtype: string; role: "feature" | "target" | "info"; description_ko: string }[];
    missing_before: Record<string, number>;
    missing_after: Record<string, number>;
    class_balance: { stand: number; hit: number; double: number };
    preview: Record<string, string | number | null>[];
    groupby_dealer_up: {
      dealer_up_label: string;
      n: number;
      dealer_bust_rate: number;
      hit_rate: number;
      double_rate: number;
      mean_reward: number;
    }[];
  };
  encoding: {
    backend: "category_encoders" | "builtin";
    label_encoder: { column: "hand_type"; classes: string[]; codes: number[] };
    binary_encoder: { column: "dealer_up_label"; bits: number; mapping: { label: string; bits: number[] }[] };
  };
  scaling: {
    selected: ScalerName;
    features: string[];
    comparison: {
      scaler: "none" | ScalerName;
      knn_accuracy: number;
      logistic_accuracy: number;
      stats: { feature: string; min: number; q1: number; median: number; q3: number; max: number }[];
    }[];
  };
  pca: {
    explained_variance_2d: [number, number];
    explained_variance_3d: [number, number, number];
    loadings: { feature: string; pc: [number, number, number] }[];
    points: { x: number; y: number; z: number; label: 0 | 1 | 2; player_total: number; soft: boolean; dealer_up: number }[];
  };
  regression: {
    target: "p_win_stand";
    mse: number;
    rmse: number;
    mae: number;
    mape: number;
    r2_train: number;
    r2_test: number;
    intercept: number;
    coefficients: { feature: string; coef: number }[];
    scatter: { actual: number; predicted: number }[];
  };
  classifiers: ClassifierReport[];
  baselines: { model_id: ModelId; accuracy: number; agreement_with_optimal: number }[];
  qlearning: { episodes: number; states_visited: number; curve: { episode: number; avg_reward: number; epsilon: number }[] };
  mlp: {
    device: DeviceInfo;
    curve: { epoch: number; train_loss: number; val_loss: number; val_accuracy: number }[];
    /** Inner train/validation split of the MLP, by shoe (mirrors backend/pipeline.py). */
    split?: { by: "shoe_id"; n_train_shoes: number; n_val_shoes: number; n_train_rows: number; n_val_rows: number };
  };
  betting: BettingReport;
}

// ---------- 3.4 Arena ----------
export interface ArenaParams {
  hands: number;
  bet: number;
  bankroll: number;
  seed: number;
  models: ModelId[];
  bet_policy: BetPolicy;
  apply_dynamic_to_optimal: boolean;
}

export interface ArenaStanding {
  model_id: ModelId;
  name_ko: string;
  hands_played?: number;
  final_bankroll: number;
  net: number;
  roi: number;
  win_rate: number;
  push_rate: number;
  loss_rate: number;
  blackjacks: number;
  busts: number;
  max_drawdown: number;
  broke_at_hand: number | null;
  agreement_with_optimal: number;
  avg_bet: number;
  total_wagered: number;
  roi_on_wagered: number;
  doubles: number;
  bet_mode: "flat" | "dynamic";
}

export interface ArenaResult {
  hands_played: number;
  hands_total: number;
  bet: number;
  starting_bankroll: number;
  bundle_version: string | null;
  bet_policy: BetPolicy;
  series: { hand: number[]; bankrolls: Partial<Record<ModelId, number[]>> };
  standings: ArenaStanding[]; // sorted by final_bankroll desc
}

// ---------- 3.5 Game ----------
export type Rank = "A" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "10" | "J" | "Q" | "K";
export type Suit = "S" | "H" | "D" | "C";
export type CardView = { id: string; hidden: false; rank: Rank; suit: Suit } | { id: string; hidden: true };

export interface HandView {
  cards: CardView[];
  total: number;
  soft: boolean;
  blackjack: boolean;
  busted: boolean;
}

export type Phase = "betting" | "player_turn" | "settled";
export type Outcome = "blackjack" | "win" | "dealer_bust" | "push" | "lose" | "bust" | "dealer_blackjack";

export type GameEvent =
  | { type: "shuffle" }
  | { type: "deal"; to: "player" | "dealer"; card: CardView }
  | { type: "reveal"; card: CardView }
  | { type: "dealer_draw"; card: CardView }
  | { type: "double"; added_bet: number; total_bet: number }
  | { type: "settle"; outcome: Outcome; net: number; payout: number };

export type AllowedAction = "deal" | "hit" | "stand" | "double" | "rebuy";

export interface ShoeState {
  decks: 6;
  total_cards: 312;
  remaining: number;
  dealt: number;
  cut_index: number;
  penetration: number;
  cut_card_reached: boolean;
  running_count: number;
  true_count: number;
  decks_remaining: number;
}

export interface SessionStatsView {
  hands: number;
  wins: number;
  losses: number;
  pushes: number;
  blackjacks: number;
  busts: number;
  net: number;
  peak_bankroll: number;
  win_streak: number;
  best_streak: number;
  rebuys: number;
  human_decisions: number;
  optimal_agreements: number;
  agreement_rate: number | null;
}

export interface GameState {
  session_id: string;
  revision: number; // incremented on every server mutation; echoed as expected_revision

  phase: Phase;
  round: number;
  bankroll: number;
  bet: number;
  last_bet: number;
  min_bet: 10;
  max_bet: number;
  doubled: boolean;
  player: HandView;
  dealer: HandView;
  outcome: Outcome | null;
  net: number;
  allowed_actions: AllowedAction[];
  can_rebuy: boolean;
  shoe: ShoeState;
  stats: SessionStatsView;
  history: RoundRecord[];
  events: GameEvent[];
}

export interface RoundRecord {
  round: number;
  bet: number;
  doubled: boolean;
  player_cards: CardView[];
  dealer_cards: CardView[];
  player_total: number;
  dealer_total: number;
  outcome: Outcome;
  net: number;
  bankroll_after: number;
  decisions: {
    player_total: number;
    soft: boolean;
    dealer_up: number;
    action: Action;
    optimal: Action;
    agreed: boolean;
    source: "human" | "autopilot";
  }[];
}

export interface Advice {
  bundle_version: string | null;
  can_double: boolean;
  state: { player_total: number; soft: boolean; dealer_up: number; num_cards: number; true_count: number };
  optimal: { action: Action; ev_stand: number; ev_hit: number; ev_double: number | null; p_win_stand: number };
  selected: ModelId;
  models: {
    model_id: ModelId;
    name_ko: string;
    action: Action;
    p_stand: number;
    p_hit: number;
    p_double: number;
    confidence: number;
    latency_ms: number;
  }[];
  consensus: { stand: number; hit: number; double: number; action: Action; agrees_with_optimal: boolean } | null;
  matrix_cell: { hand_type: "hard" | "soft"; row_total: number; col_up: number };
}

export interface BetAdvice {
  bundle_version: string | null;
  policy: BetPolicy;
  base_bet: number;
  shoe_true_count: number;
  decks_remaining: number;
  penetration: number;
  predicted_edge: number;
  recommended_multiplier: BetMultiplier;
  recommended_bet: number;
  ml_kelly: { multiplier: BetMultiplier; bet: number; predicted_edge: number };
  q_bet: { multiplier: BetMultiplier; bet: number };
  reason_ko: string;
}
