# Blackjack ML Studio: 엔드투엔드 머신러닝 파이프라인 및 라스베이거스 블랙잭 웹 애플리케이션

본 프로젝트는 **6덱 슈(Shoe) 블랙잭(`Stand / Hit / Double Down`)**을 대상으로 **데이터 생성 → 누수 차단 전처리·학습·평가 → 동적 베팅 모델링 → 실시간 웹 게임 배포(Hot-Swap)**까지 단일 파이프라인으로 연결한 로컬 웹 애플리케이션입니다. 학습 시 시스템의 **CUDA GPU**와 **CPU** 가용 여부를 자동 판별하며, 클래식 라스베이거스 스타일의 인터랙티브 카지노 테이블과 2D·3D 데이터·지표 시각화 대시보드를 제공합니다.

상세한 실험 설계, 수학적 모델링, 실측 성능 분석은 [종합 과제 보고서](docs/REPORT.md)를 참고하시기 바랍니다.

## 주요 기능

- **12단계 원 파이프라인(`ML Pipeline Lab`)**: 웹 UI 또는 CLI(`pipeline.py`)에서 시뮬레이션 핸드 수, 랜덤 시드, 스케일러, 분류기 하이퍼파라미터, 연산 장치(`auto / cuda / cpu`)를 조정하여 데이터 생성부터 핫스왑 배포까지 일괄 실행합니다.
- **CUDA / CPU 자동 선택 및 폴백**: `torch.cuda.is_available()` 및 행렬 연산 프로브(`sm_120` 포함)를 수행하여 GPU 환경에서는 **CUDA**로 `PyTorch MLP`를 학습하고, 미지원 환경이나 런타임 오류 발생 시 **CPU**로 자동 전환합니다. 추론은 단일 행 지연 시간을 최소화하기 위해 CPU에서 수행합니다.
- **3클래스 액션(`Stand / Hit / Double Down`) 및 동적 베팅(`1× / 2× / 4× / 8×`)**: Bellman 동적 계획법(DP)으로 산출한 최적 기대수익(EV)을 기준선으로 6종의 ML·강화학습·신경망 모델을 학습하며, 슈의 Hi-Lo `true_count`에 따라 베팅 배수를 조절하는 **ML 켈리(Ridge + 프랙셔널 켈리)**와 **Q-러닝 베팅 사이저**를 함께 학습합니다.
- **4개 전용 탭 구성**:
  1. **카지노 테이블**: 에메랄드 펠트·마호가니 레일 UI, SVG 트럼프 카드, 슈 딜링·3D 홀카드 플립 애니메이션(`Framer Motion`), `Web Audio API` 합성 효과음(음소거 저장), 6덱 슈 컷카드·Hi-Lo 게이지, 실시간 AI 코치 HUD(사전 베팅 코치 + 핸드 내 3클래스 확률·EV·합의 투표·미니 전략표), 속도 조절 가능한 AI 오토파일럿.
  2. **파이프라인 실습**: `표준 학습 시작`·`빠른 테스트 학습` 원클릭 실행과 4단계 진행 요약 바를 전면에 배치하고, 22개 하이퍼파라미터·연산 장치 설정 및 12단계 상세 타임라인·실시간 로그는 접이식 고급 패널로 제공합니다.
  3. **데이터·지표 시각화**: 상단 핵심 KPI 4개와 4개 하위 탭(**핵심 요약**, **3D 시각화**, **동적 베팅**, **데이터·전처리 상세**)으로 구성하여 기본 화면에서는 모델 순위·3×3 혼동 행렬·3색 전략 히트맵을 요약 제공하고, `Three.js` 3D 상태 공간/전략 곡면·전처리·스케일러·회귀·학습 곡선·원본 데이터 미리보기를 필요 시 단계적으로 탐색할 수 있습니다.
  4. **AI 아레나**: 베팅 모드(`고정 베팅` / `ML 켈리` / `Q-러닝`) 선택 후 `대결 시작` 한 번으로 공통 난수(CRN) 동시 대전을 실행하며, 핸드 수·시드·참가 모델 설정과 15열 상세 리더보드는 접이식 토글로 제공합니다.

## 기술 스택

| 계층 | 구성 요소 |
| --- | --- |
| 백엔드 및 ML | Python 3.14, FastAPI, Uvicorn, scikit-learn 1.8, PyTorch(`cuda`/`cpu` 자동 선택), NumPy, Pandas, SciPy, Joblib, Pydantic |
| 프론트엔드 | React 19, TypeScript 5.9, Vite 7, Tailwind CSS 4, Framer Motion 12, Recharts 3, Three.js 0.180, Lucide React, Web Audio API |
| 테스트 | pytest (`backend/tests/test_core.py`, 69건), Vitest + React Testing Library (`frontend/src/__tests__/regressions.test.tsx`, 40건) |

## 디렉터리 구조

```text
.
├── pipeline.py                 # CLI 파이프라인 실행기
├── requirements.txt            # Python 의존성 (CUDA PyTorch 유지를 위해 torch 버전 미고정)
├── run.ps1                     # Windows PowerShell 설치·빌드·실행 통합 스크립트
├── artifacts/                  # 런타임 산출물 (불변 세대 디렉터리 + current.json 포인터)
│   ├── current.json            # 활성 모델 세대 단일 원자적 포인터
│   └── generations/<version>/  # blackjack_dataset.csv, bundle.joblib, report.json
├── backend/
│   ├── blackjack.py            # 6덱 슈, Hi-Lo 카운팅, 3클래스 라운드 상태 머신
│   ├── strategy.py             # 몬테카를로 딜러 롤아웃 + 3클래스 Bellman DP 최적 전략표
│   ├── data.py                 # shoe_id 단위 6덱 슈 시뮬레이션 데이터 생성기
│   ├── features.py             # 누수 차단 Preprocessor, 내장 BinaryEncoder, 스케일러 비교, PCA
│   ├── models.py               # Linear/Logistic/KNN/SVC/RF/Q-Learning/PyTorch MLP 및 장치 선택
│   ├── betting.py              # Ridge+Hi-Lo 켈리 및 Q-러닝 동적 베팅 사이저
│   ├── policies.py             # 서빙 정책 래퍼, 합법 액션 마스킹, 확률 룩업 테이블
│   ├── registry.py             # 불변 세대 커밋, 원자적 핫스왑, 락 기반 리로드
│   ├── jobs.py                 # 비동기 작업 관리자, 협력적 취소, 커밋 게이트
│   ├── pipeline.py             # 12단계 파이프라인 오케스트레이터
│   ├── arena.py                # 공통 난수(CRN) 모델 대결 엔진
│   ├── game.py                 # 세션 저장소, revision 낙관적 동시성 제어, AI 코치 조언
│   ├── api.py                  # FastAPI REST 엔드포인트, CORS, 정적 SPA 서빙
│   └── tests/test_core.py      # 백엔드·ML·동시성 단위 및 통합 테스트 (69건)
├── frontend/                   # React + Vite + TypeScript 프론트엔드
│   ├── src/api/                # 백엔드 계약 타입(types.ts) 및 API 클라이언트(client.ts)
│   ├── src/context/            # 원자적 번들 세대 동기화(ModelsContext.tsx)
│   ├── src/hooks/              # useGameSession, useJob, useHotkeys, useSound
│   ├── src/components/         # table/, lab/, analytics/, arena/, common/
│   └── src/__tests__/          # Vitest 회귀 테스트 (40건)
└── docs/
    └── REPORT.md               # 과제 제출용 종합 기술 보고서
```

## 빠른 시작 (Windows PowerShell)

### 1. 의존성 설치 및 프론트엔드 빌드

기존에 설치된 CUDA 지원 PyTorch(`torch 2.11.0+cu128` 등)가 유지되도록 `requirements.txt`는 `torch` 버전을 고정하지 않습니다.

```powershell
.\run.ps1 -Install
.\run.ps1 -Build
```

### 2. 파이프라인 실행 (CLI)

기본 설정(`30,000` 핸드, `200,000` Q-러닝 에피소드, `30` MLP 에폭)으로 전체 데이터 생성·학습·평가를 실행하고 `artifacts/current.json`에 원자적으로 배포합니다.

```powershell
# 기본 전체 파이프라인 실행 (RTX 5070 CUDA 기준 약 29초)
python pipeline.py

# 빠른 실습용 단축 실행
python pipeline.py --n-hands 5000 --q-episodes 20000 --mlp-epochs 5 --seed 42

# CPU 강제 실행 테스트
python pipeline.py --device cpu --n-hands 5000 --q-episodes 20000 --mlp-epochs 5
```

### 3. 웹 애플리케이션 실행

```powershell
# 프로덕션 단일 서버 실행 (FastAPI가 API와 frontend/dist를 동시 서빙 후 브라우저 자동 실행)
.\run.ps1

# 개발 모드 실행 (Uvicorn --reload + Vite HMR, 포트 지정 가능)
.\run.ps1 -Dev -Port 8000
```

프로덕션 모드에서는 `http://127.0.0.1:8000`에서 즉시 접속할 수 있습니다. 웹 UI의 **파이프라인 실습** 탭에서 재학습을 실행하면 서버를 재시작하지 않고도 새 모델 세대가 즉시 게임에 반영됩니다.

## 주요 REST API 요약

모든 게임 상태 변경 엔드포인트(`deal`, `hit`, `stand`, `double`, `rebuy`)는 중복 요청 및 다중 탭 충돌을 방지하기 위해 `expected_revision` 필드를 필수로 요구하며, 불일치 시 `409 INVALID_ACTION`을 반환합니다.

| 메서드 | 경로 | 설명 |
| --- | --- | --- |
| `GET` | `/api/health` | 서버 상태, 활성 `bundle_version`, Python/PyTorch/CUDA 시스템 정보 |
| `GET` | `/api/models` | 9개 모델 목록, 가용 상태, 테스트 정확도, 최적 전략 일치율 (`X-Bundle-Version` 헤더 포함) |
| `POST` | `/api/models/reload` | 디스크의 최신 `artifacts/current.json` 세대를 메모리로 안전하게 리로드 |
| `GET` | `/api/report` | 최신 학습 리포트 JSON (`schema_version: 2`, 전처리·회귀·분류·PCA·동적 베팅 지표) |
| `GET` | `/api/strategy/maps` | 모델별 260셀(Hard 17×10, Soft 9×10) 3클래스 전략 맵 및 최적 EV 테이블 |
| `GET` | `/api/pipeline/defaults` | 파이프라인 기본 파라미터 및 유효 범위 |
| `POST` | `/api/pipeline/run` | 비동기 파이프라인 작업 시작 (`202`, `job_id` 반환) |
| `POST` | `/api/arena/run` | 비동기 AI 아레나 대전 시작 (`flat`, `ml_kelly`, `q_bet` 지원) |
| `GET` | `/api/jobs/{job_id}` | 작업 진행률, 단계별 상태, 증분 로그(`log_since`) 및 아레나 중간 결과 조회 |
| `POST` | `/api/jobs/{job_id}/cancel` | 작업 협력적 취소 요청 (`cancel_accepted`, `already_committing` 반환) |
| `POST` | `/api/game/sessions` | 새 6덱 블랙잭 세션 생성 (초기 시드머니 `$1,000`) |
| `GET` | `/api/game/sessions/{sid}` | 락 기반 일관성 보장 세션 스냅샷 조회 |
| `GET` | `/api/game/sessions/{sid}/bet-advice` | 현재 슈 `true_count` 기반 동적 베팅 배수(`1×~8×`) 및 추천 금액 조회 |
| `POST` | `/api/game/sessions/{sid}/deal` | 베팅 확정 및 카드 배분 (`bet`, `expected_revision`) |
| `GET` | `/api/game/sessions/{sid}/advice` | 현재 핸드 기준 전 모델 3클래스 확률·EV 비교 및 합의 투표 조회 |
| `POST` | `/api/game/sessions/{sid}/hit` | 카드 1장 추가 (`source`, `expected_revision`) |
| `POST` | `/api/game/sessions/{sid}/stand` | 플레이어 턴 종료 및 딜러 `S17` 정산 (`source`, `expected_revision`) |
| `POST` | `/api/game/sessions/{sid}/double` | 2장 핸드 더블 다운(베팅 2배, 카드 1장 추가 후 즉시 정산) |
| `POST` | `/api/game/sessions/{sid}/rebuy` | 잔액 `$10` 미만 시 `$1,000` 리바이 (`expected_revision`) |

## 테스트 및 검증 명령

```powershell
# 백엔드 단위·통합·동시성·누수 차단 테스트 (69건)
python -m pytest backend/tests -q

# 프론트엔드 회귀 테스트 (40건), TypeScript 타입 검증, 프로덕션 빌드
Push-Location frontend
npm run test
npm run typecheck
npm run build
Pop-Location
```

## 블랙잭 게임 단축키

카지노 테이블 탭에서 오토파일럿이 비활성화된 상태일 때 `KeyboardEvent.code` 기준으로 동작하므로 한글 IME 입력 상태에서도 동일하게 작동합니다. 버튼이나 입력 필드에 포커스가 있을 때 `Space`는 해당 컨트롤의 기본 동작을 유지합니다.

- `H`: 히트(Hit)
- `S`: 스탠드(Stand)
- `D`: 더블 다운(Double Down, 2장 핸드 및 잔액 충분 시)
- `Space`: 딜(Deal) 또는 직전 베팅액 자동 리벳(Rebet) 후 딜
