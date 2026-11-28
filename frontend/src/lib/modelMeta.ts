import type { Action, BetPolicy, ModelId, Outcome } from "../api/types";

export const MODEL_IDS: ModelId[] = ["random", "simple17", "optimal", "logistic", "knn", "svc", "rf", "qlearning", "mlp"];

export const MODEL_COLORS: Record<ModelId, string> = {
  random: "#94A3B8", simple17: "#F59E0B", logistic: "#3B82F6", knn: "#10B981", svc: "#A855F7",
  rf: "#84CC16", qlearning: "#F43F5E", mlp: "#06B6D4", optimal: "#D4AF37",
};

export const MODEL_NAMES: Record<ModelId, string> = {
  random: "무작위", simple17: "단순 17 규칙", optimal: "최적 기본 전략", logistic: "로지스틱 회귀",
  knn: "K-최근접 이웃(KNN)", svc: "서포트 벡터 머신(SVC)", rf: "랜덤 포레스트", qlearning: "Q-러닝", mlp: "PyTorch MLP",
};

/** Models whose advice is always available (no trained bundle needed). */
export const FALLBACK_MODELS: ModelId[] = ["optimal", "simple17", "random"];

export const ACTIONS: Action[] = ["stand", "hit", "double"];
export const ACTION_COLORS: Record<Action, string> = { stand: "#10B981", hit: "#E11D48", double: "#D4AF37" };
export const ACTION_KO: Record<Action, string> = { stand: "스탠드", hit: "히트", double: "더블" };
export const ACTION_EN: Record<Action, string> = { stand: "STAND", hit: "HIT", double: "DOUBLE" };
export const ACTION_IDX: Record<Action, number> = { stand: 0, hit: 1, double: 2 };

export const BET_POLICY_KO: Record<BetPolicy, string> = {
  flat: "고정 베팅",
  ml_kelly: "ML 켈리 동적 베팅",
  q_bet: "Q-러닝 동적 베팅",
};

export const OUTCOME_META: Record<Outcome, { en: string; ko: string; tone: "win" | "lose" | "push" | "bj" }> = {
  blackjack: { en: "BLACKJACK!", ko: "블랙잭 · 3:2 지급", tone: "bj" },
  win: { en: "WIN", ko: "승리", tone: "win" },
  dealer_bust: { en: "DEALER BUST", ko: "딜러 버스트 · 승리", tone: "win" },
  push: { en: "PUSH", ko: "무승부 · 베팅 반환", tone: "push" },
  lose: { en: "LOSE", ko: "패배", tone: "lose" },
  bust: { en: "BUST", ko: "버스트 · 21 초과", tone: "lose" },
  dealer_blackjack: { en: "DEALER BLACKJACK", ko: "딜러 블랙잭 · 패배", tone: "lose" },
};

export const modelColor = (id: ModelId, fromApi?: string) => fromApi || MODEL_COLORS[id];
