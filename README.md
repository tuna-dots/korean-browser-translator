# 한국어 번역기 — YouTube · X · 웹 이미지 번역기 (v1.2.0)

<p align="center">
  <img src="docs/poster.png" alt="한국어 번역기 v1.2.0 기능 및 사용법 포스터" width="100%">
</p>

Windows 10/11 (x64)용 **Chrome · 네이버 웨일(Naver Whale)** 번역 확장앱입니다.  
YouTube 댓글·실시간 채팅·영상 제목, X 게시물·프로필 소개·커뮤니티 메모, 일반 웹페이지, 그리고 **화면에 다 들어오지 않는 큰 이미지·긴 만화 식질**까지 읽던 자리에서 바로 번역합니다.

---

## 주요 기능

- **7가지 AI 번역 공급자 지원**
  - **ChatGPT 로그인:** 공식 Sign in with ChatGPT (OAuth + PKCE) 구독 계정 연결
  - **4사 공식 API:** OpenAI API, Google Gemini API, xAI Grok API, Anthropic Claude API
  - **로컬 LLM:** Ollama, LM Studio, vLLM 등 OpenAI 호환 로컬 서버 (`/v1/models` 및 Ollama `/api/tags` 자동 조회)
  - **로컬 AI CLI:** PC에 설치된 Codex CLI, Gemini CLI, Claude Code CLI 또는 사용자 지정 CLI
- **다층 탭 구조 설정 워크스페이스**
  - `연결 · 공급자` / `번역 · 모델` / `자동 번역` / `이미지 · 식질` / `안내 · 정보` 5개 탭으로 깔끔하게 분리
  - 다크·라이트 시스템 테마 자동 대응, 커스텀 토글 스위치, 모델 ID 직접 입력 지원
- **YouTube · X 실시간 자동 번역 & 작성 문장 번역**
  - 번역문은 원래 글 위치에, 원문은 아래 작은 회색 글씨로 유지(원문 링크·이모지 보존)
  - 실시간 채팅은 현재 화면에 보이는 글부터 우선 처리하고 지나간 요청은 자동 취소
  - YouTube·X 댓글/게시물 입력창 옆 버튼으로 **자연스럽게 · 공손하게 · 편하게** 3가지 번역 + 역번역 비교 후 바로 삽입
- **큰 이미지 스크롤 번역 · 자동 분할 식질**
  - 화면 안에 다 들어오지 않는 이미지도 원본 로드 또는 **자동 스크롤 다중 캡처 스티칭**으로 전체 확보
  - 세로로 긴 만화·웹툰·인포그래픽은 겹침 구간을 두고 자동 분할 번역한 뒤 원본 좌표로 중복 없이 병합
  - 한국어 단어 단위 줄바꿈, 둥근 배경 패치, 복잡한 그림 배경 자동 외곽선 적용, 스크롤을 따라다니는 플로팅 툴바(`보정 · PNG 저장 · 원본 보기 · 닫기`)
- **로컬 암호화 보안 (Windows DPAPI)**
  - OAuth 토큰과 모든 API 키는 `%LOCALAPPDATA%\KoreanBrowserTranslator\credentials.dpapi`에 Windows 현재 사용자 전용 DPAPI 암호화로만 저장
  - 브라우저 확장 저장소, 웹 페이지, 로그에 평문 키나 토큰을 절대 남기지 않음

---

## 설치 및 빠른 시작

1. **릴리즈 다운로드 및 압축 해제**
   - [Releases](../../releases)에서 최신 `한국어 번역기-1.2.0-친구공유용.zip`을 내려받아 계속 사용할 폴더(예: `C:\Apps\한국어 번역기`)에 압축을 풉니다.
2. **로컬 보조 프로그램 등록**
   - 압축을 푼 폴더에서 **`설치.cmd`**를 실행합니다. (관리자 권한 및 별도 런타임 설치 불필요)
3. **브라우저에 확장앱 로드**
   - Chrome 주소창에 `chrome://extensions` (웨일은 `whale://extensions`)를 입력하고 **개발자 모드**를 켭니다.
   - **압축해제된 확장 프로그램을 로드합니다**를 눌러 압축 해제한 폴더 안의 **`extension`** 폴더를 선택합니다.
4. **공급자 연결 및 시작**
   - 확장앱 팝업 → **설정 열기** → **`연결 · 공급자`** 탭에서 ChatGPT 로그인, 4사 API 키, 로컬 LLM 또는 CLI를 연결합니다.
   - **`번역 · 모델`** 탭에서 출력 언어·모델·문체를 고른 뒤 **설정 저장·번역 시작**을 누릅니다.

---

## 이미지 번역 · 식질 사용법

- **웹 페이지 이미지:** 이미지 위에서 우클릭 → **이미지 번역·식질**. 화면보다 큰 이미지도 자동으로 전체를 불러오거나 스크롤 캡처해 식질합니다.
- **내 이미지 파일:** 팝업의 **이미지 번역** 또는 설정의 **`이미지 · 식질` → 이미지 파일 선택·번역 열기**에서 PNG/JPEG/WebP/GIF(최대 20MB)를 바로 번역·식질·PNG 저장할 수 있습니다.
- **보정:** 식질 툴바의 **보정**을 누르면 말풍선 영역 드래그 이동, 위치·크기·글자 크기·정렬·색상·덮기 색을 API 재요청 없이 즉시 수정할 수 있습니다.
- **로컬 OCR 모드:** 이미지 자체를 외부 서버로 보내고 싶지 않거나 CLI 공급자를 쓸 때는 `Windows 로컬 OCR → 텍스트 번역` 방식을 선택하세요.

---

## 개발 및 빌드

Node.js 24+, .NET SDK 10, pnpm 환경에서 다음 순서로 검증·빌드·패키징합니다.

```powershell
pnpm install --store-dir .deps-store
node tools/check.mjs
node --test tests/*.test.mjs
node tools/build.mjs
python tools/package-release.py
```

### 프로젝트 구조
- `extension/` — Chrome/Whale MV3 확장앱 UI, 콘텐츠 스크립트, 이미지 분할·식질 엔진
- `host/` — 로컬 Native Messaging 호스트 (OAuth, 4사 API·로컬·CLI 어댑터, DPAPI Vault, 스케줄러, Windows OCR)
- `shared/` — 공용 정책, 공급자 메타데이터, 언어·추론 검증 모듈
- `native-launcher/` — .NET 10 자체 포함 Windows Native Messaging 실행기
- `setup/` — `설치.cmd` / `제거.cmd` 및 사용법 안내
- `docs/` — 기능 및 사용법 설명 포스터 (`docs/poster.png`)
- `tests/` — 단위 테스트 (107개 통과)
