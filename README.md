# 한국어 번역기 — YouTube · X · 웹 이미지 번역기 (v1.3.2)

<p align="center">
  <img src="docs/poster-01-hero.png" alt="한국어 번역기 v1.2.0 표지" width="100%">
</p>

<p align="center">
  <a href="https://github.com/tuna-dots/korean-browser-translator/releases/latest">
    <img src="https://img.shields.io/badge/Download-v1.3.2%20Release-2563eb?style=for-the-badge&logo=github" alt="최신 릴리즈 다운로드">
  </a>
  <a href="https://github.com/tuna-dots/korean-browser-translator/releases">
    <img src="https://img.shields.io/badge/All%20Releases-View%20Versions-0f172a?style=for-the-badge" alt="전체 릴리즈 보기">
  </a>
</p>

> **바로 다운로드:** [최신 릴리즈 페이지로 이동 (v1.3.2)](https://github.com/tuna-dots/korean-browser-translator/releases/latest) · [전체 릴리즈 목록](https://github.com/tuna-dots/korean-browser-translator/releases)

Windows 10/11 (x64)용 **Chrome · 네이버 웨일(Naver Whale)** 번역 확장앱입니다.  
YouTube 댓글·실시간 채팅·영상 제목, X 게시물·프로필 소개·커뮤니티 메모, 일반 웹페이지, 그리고 **화면에 다 들어오지 않는 큰 이미지·긴 만화 식질**까지 읽던 자리에서 바로 번역합니다.

---

## 7가지 AI 엔진 · 다층 설정 워크스페이스

<p align="center">
  <img src="docs/poster-02-providers.png" alt="7가지 AI 공급자 및 다층 설정 워크스페이스" width="100%">
</p>

- **ChatGPT 로그인:** 공식 Sign in with ChatGPT (OAuth + PKCE) 구독 계정 연결
- **4사 공식 API:** OpenAI API, Google Gemini API, xAI Grok API, Anthropic Claude API
- **로컬 LLM:** Ollama, LM Studio, vLLM 등 OpenAI 호환 로컬 서버 (`/v1/models` 및 Ollama `/api/tags` 자동 조회)
- **로컬 AI CLI:** PC에 설치된 Codex CLI, Gemini CLI, Claude Code CLI 또는 사용자 지정 CLI
- **다층 탭 설정창:** `연결 · 공급자` / `번역 · 모델` / `자동 번역` / `이미지 · 식질` / `안내 · 정보` 5개 탭 분리, 다크·라이트 자동 대응, 모델 ID 직접 입력 지원
- **로컬 암호화 보안 (Windows DPAPI):** OAuth 토큰과 모든 API 키는 `%LOCALAPPDATA%\KoreanBrowserTranslator\credentials.dpapi`에 현재 사용자 전용 DPAPI 암호화로만 보관

---

## 주요 기능 · 큰 이미지 스크롤 식질

<p align="center">
  <img src="docs/poster-03-features.png" alt="YouTube·X 실시간 번역 및 큰 이미지 스크롤·분할 식질" width="100%">
</p>

- **YouTube · X 실시간 자동 번역:** 번역문은 원래 글 위치에, 원문은 아래 작은 회색 글씨로 유지하며 원문 링크·이모지를 보존합니다.
- **큰 이미지 스크롤 번역 · 자동 분할 식질:**
  - 화면 안에 다 들어오지 않는 이미지도 원본 로드 또는 **자동 스크롤 다중 캡처 스티칭**으로 전체 확보
  - 세로로 긴 만화·웹툰·포스터는 겹침 구간을 두고 자동 분할 번역한 뒤 원본 좌표로 중복 없이 병합
  - **하이브리드 AI 크롭 식질 & 이미지 전용 API·모델 분리:** 텍스트 번역 공급자와 별개로 이미지 인식(Vision) 및 AI 크롭 편집 전용 API(Google Gemini `gemini-2.5-flash-image` · OpenAI `gpt-image-1` 등)를 지정해, 단순 말풍선은 캔버스 플로드필로, 그림·표지 위 복잡한 글자만 조각내어 AI 편집 후 외곽 페더링 합성
  - **접을 수 있는 플로팅 툴바:** `텍스트 보기 · 보정 · PNG 저장 · 원본 보기 · 숨기기 · 닫기` (숨기기 시 작은 반투명 `도구` 버튼으로 축소)
- **작성 문장 번역 (3가지 뉘앙스):** YouTube·X 입력창 옆 버튼으로 **자연스럽게 · 공손하게 · 편하게** 3가지 번역과 역번역을 비교하고 클릭 한 번으로 바로 삽입합니다.

---

## 설치 및 빠른 시작

<p align="center">
  <img src="docs/poster-04-guide.png" alt="3단계 설치 및 빠른 시작 가이드" width="100%">
</p>

1. **릴리즈 다운로드 및 압축 해제:** [Releases 페이지](https://github.com/tuna-dots/korean-browser-translator/releases/latest)에서 최신 `한국어 번역기-1.3.2-친구공유용.zip`을 내려받아 계속 사용할 폴더(예: `C:\Apps\한국어 번역기`)에 압축을 풉니다.
2. **로컬 보조 프로그램 등록:** 압축을 푼 폴더에서 **`설치.cmd`**를 실행합니다. (관리자 권한 및 별도 런타임 설치 불필요)
3. **브라우저에 확장앱 로드:** Chrome(`chrome://extensions`) 또는 웨일(`whale://extensions`)에서 **개발자 모드**를 켜고 **`extension`** 폴더를 로드합니다.
4. **공급자 연결 및 시작:** 확장앱 설정의 **`연결 · 공급자`** 탭에서 ChatGPT 로그인, 4사 API 키, 로컬 LLM 또는 CLI를 연결하고 **`번역 · 모델`**에서 모델을 고른 뒤 저장합니다.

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
- `docs/` — 4장 와이드 기능·사용법 포스터 시리즈 (`poster-01-hero.png` ~ `poster-04-guide.png`)
- `tests/` — 단위 테스트 (112개 통과)
