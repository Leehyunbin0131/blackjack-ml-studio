"""Shoe-play dataset generator: one row per player decision + one row per hand (bet sizing)."""
from __future__ import annotations

import random

import numpy as np
import pandas as pd

from .blackjack import ACTIONS, Round, Shoe, card_stream, count_events, hand_value, play_hand, up_label
from .strategy import OptimalTable

HAND_COLS = ["pre_deal_true_count", "pre_deal_decks_remaining", "pre_deal_penetration", "bet_units_reward"]


def optimal_policy(opt: OptimalTable):
    return lambda r: opt.action(r.player_total, r.player_soft, r.dealer_up, r.can_double)


def generate(n_hands: int, opt: OptimalTable, behavior_epsilon: float = 0.3, missing_rate: float = 0.02,
             seed: int = 42, record_decisions: bool = True, check=None, progress=None):
    """Returns (decisions_df, hands_df).

    `bet_units_reward` is the hand's result under *optimal* play on the very same upcoming
    shoe cards (common-random-numbers peek), so bet sizing learns the shoe's edge rather than
    the exploration noise of the behaviour policy. `final_reward` is the behaviour result.

    Every row carries `shoe_id` (one per shuffle). The peek only reads the current shoe's own
    card array, so any card a hand can touch belongs to its shoe: splitting train/test by
    `shoe_id` keeps every card of a held-out shoe out of training targets.
    """
    rng = random.Random(seed)
    shoe = Shoe(random.Random(seed + 1))
    policy = optimal_policy(opt)
    rows, hands = [], []
    shoe_id = 0
    tick = max(1, n_hands // 50)
    for hid in range(n_hands):
        if hid % tick == 0:
            if check:
                check()
            if progress:
                progress(hid / n_hands)
        if shoe.cut_card_reached:
            shoe.shuffle()
            shoe_id += 1
        tc0, dr0, pen0 = shoe.true_count, shoe.decks_remaining, shoe.penetration
        if behavior_epsilon > 0:
            peek = card_stream(shoe.cards[shoe.pos:shoe.pos + 40], seed * 1_000_003 + hid)
            opt_reward = play_hand(policy, peek, peek).net
        rnd = Round(1.0, shoe.draw, shoe.draw).start()
        cur = count_events(shoe, rnd.events, 0)
        hand_rows = []
        while rnd.phase == "player_turn":
            total, soft, up, cd = rnd.player_total, rnd.player_soft, rnd.dealer_up, rnd.can_double
            lk = opt.lookup(total, soft, up, cd)
            if behavior_epsilon > 0 and rng.random() < behavior_epsilon:
                a = rng.randrange(3 if cd else 2)
            else:
                a = lk["label"]
            if record_decisions:
                hand_rows.append({
                    "hand_id": hid, "shoe_id": shoe_id, "decision_idx": len(hand_rows), "player_total": total,
                    "hand_type": "soft" if soft else "hard", "dealer_up_label": up_label(up), "dealer_up": up,
                    "num_cards": rnd.num_cards, "can_double": int(cd), "true_count": shoe.true_count,
                    "running_count": shoe.running_count, "cards_remaining": shoe.remaining,
                    "action_taken": ACTIONS[a], "optimal_action": lk["action"], "label": lk["label"],
                    "ev_stand": lk["ev_stand"], "ev_hit": lk["ev_hit"],
                    "ev_double": np.nan if lk["ev_double"] is None else lk["ev_double"],
                    "p_win_stand": lk["p_win_stand"]})
            rnd.act(a)
            cur = count_events(shoe, rnd.events, cur)
        reward = rnd.net
        if behavior_epsilon <= 0:
            opt_reward = reward
        if hand_rows:
            busted = rnd.outcome == "bust"
            d_total = hand_value(rnd.dealer)[0]
            for r in hand_rows:
                r.update(final_reward=reward,
                         dealer_final=None if busted else ("bust" if d_total > 21 else str(d_total)),
                         dealer_busted=np.nan if busted else float(d_total > 21),
                         pre_deal_true_count=tc0, pre_deal_decks_remaining=round(dr0, 4),
                         pre_deal_penetration=round(pen0, 4), bet_units_reward=opt_reward)
            rows += hand_rows
        hands.append((hid, shoe_id, tc0, round(dr0, 4), round(pen0, 4), opt_reward, reward))
    hands_df = pd.DataFrame(hands, columns=["hand_id", "shoe_id", *HAND_COLS, "behavior_units_reward"])
    df = pd.DataFrame(rows)
    if len(df) and missing_rate > 0:
        mask = np.random.default_rng(seed).random(len(df)) < missing_rate
        df.loc[mask, "true_count"] = np.nan
    if progress:
        progress(1.0)
    return df, hands_df


COLUMN_INFO = [
    ("hand_id", "info", "핸드 식별자"), ("shoe_id", "info", "슈(셔플) 식별자 · 학습/테스트 분할 단위"),
    ("decision_idx", "info", "핸드 내 결정 순번"),
    ("player_total", "feature", "플레이어 합계"), ("hand_type", "feature", "하드/소프트 (LabelEncoder)"),
    ("dealer_up_label", "feature", "딜러 업카드 범주 (BinaryEncoder)"), ("dealer_up", "feature", "딜러 업카드 값 (A=11)"),
    ("num_cards", "feature", "플레이어 카드 수"), ("can_double", "feature", "더블 다운 가능 여부"),
    ("true_count", "feature", "Hi-Lo 트루 카운트 (결측 주입, 학습셋 중앙값 대치)"),
    ("running_count", "info", "Hi-Lo 러닝 카운트"), ("cards_remaining", "info", "슈 잔여 카드"),
    ("action_taken", "info", "행동 정책이 실제로 고른 행동"), ("optimal_action", "info", "최적 행동 (문자열)"),
    ("label", "target", "분류 타깃 (0=스탠드, 1=히트, 2=더블)"), ("ev_stand", "info", "스탠드 기대값 (특성 아님)"),
    ("ev_hit", "info", "히트 기대값 (특성 아님)"), ("ev_double", "info", "더블 기대값 (특성 아님)"),
    ("p_win_stand", "target", "회귀 타깃: 스탠드 시 승률"), ("final_reward", "info", "핸드 결과 (베팅 단위)"),
    ("dealer_final", "info", "딜러 최종 합계"), ("dealer_busted", "info", "딜러 버스트 여부 (학습셋 groupby 인코딩 원천)"),
    ("pre_deal_true_count", "info", "딜 직전 트루 카운트 (베팅 모델 특성)"),
    ("pre_deal_decks_remaining", "info", "딜 직전 잔여 덱 수"), ("pre_deal_penetration", "info", "딜 직전 슈 침투율"),
    ("bet_units_reward", "target", "베팅 모델 타깃: 최적 플레이 시 핸드 손익 (단위)"),
]
