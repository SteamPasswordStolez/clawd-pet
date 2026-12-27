# clawd-pet

Claude Code 데스크톱 앱의 입력창 옆에 사는 작은 Clawd예요. Claude가 하는 일에 맞춰 움직이고, 어디까지 했는지 말풍선으로 알려 줘요.

A tiny Clawd who lives next to the message box in the Claude Code desktop app. He acts out what Claude is doing and tells you how it is going. (His texts are in Korean.)

![마우스로 끌어 옮기고 말풍선으로 브리핑하는 Clawd](docs/clawd.gif)

(모드의 그리기 코드로 만든 예시 그림이에요. 실제 화면을 녹화한 것은 아니에요.)

## 설치

**Claude에게 시키기.** 아래 문장을 Claude Code에 붙여 넣으세요.

```text
Install clawd-pet by following the instructions here:
https://raw.githubusercontent.com/SteamPasswordStolez/clawd-pet/HEAD/INSTALL.md
```

**데스크톱 앱에서.** 입력창 옆 **+** → **Plugins** → **Add marketplace**에 `SteamPasswordStolez/clawd-pet`을 입력하고 **Add plugin**을 누르세요.

**터미널의 Claude Code에서.** 아래 줄을 입력하고, 마켓플레이스를 추가할지 물으면 `y`를 누른 다음 설치 범위를 고르세요.

```text
/plugin install clawd-pet --marketplace SteamPasswordStolez/clawd-pet
```

한 가지 방법으로만 설치하세요. 설치한 다음 새로 여는 세션부터 나와요.

## 할 수 있는 것

- **일하기:** 파일을 고칠 때, 명령을 돌릴 때, 생각할 때, 찾아볼 때 각각 다른 동작을 해요. 심심할 때 하는 동작까지 합치면 240가지예요.
- **옮기기:** 마우스로 끌어서 원하는 자리에 놓으세요. 놓은 자리를 기억해요.
- **브리핑:** 진행 단계, 완료, 질문, 다른 세션 소식, 사용 한도를 말풍선으로 알려 줘요. 말풍선은 누르면 사라져요.
- **쓰다듬기:** 클릭해 보세요.

![심심할 때 하는 동작들](docs/acts.gif)

## 명령

| 명령 | 하는 일 |
| --- | --- |
| `/clawd` | 숨기기. 다시 입력하면 제자리로 돌아와요 |
| `/clawd 설정` | 얼마나 움직이고 얼마나 말할지 정하기 |
| `/clawd 얌전히` | 동작량 바로 바꾸기 (가만히, 얌전히, 보통, 활발히, 신나게) |
| `/clawd 제자리` | 원래 자리로 보내기 |

## 알아 두세요

- Claude 데스크톱 앱의 Code 탭에서만 보여요. 터미널에서는 그려지지 않아요.
- Claude Code 2.1.358에서 만들고 시험했어요. 그보다 오래된 버전에서는 안 나올 수 있어요.
- 브리핑은 이미 있는 계획과 답변에서 가져와요. AI를 따로 부르지 않고, 인터넷으로 아무것도 보내지 않아요.
- 설정과 세션 소식(폴더 이름과 상태)은 내 컴퓨터의 `~/.claude` 안에만 저장돼요.
- 지우려면 `~/.claude/skills/clawd-pet` 폴더를 지우거나 플러그인 목록에서 제거하세요.

## 비공식 팬 모드

Clawd는 Anthropic의 캐릭터예요. 이 모드는 팬이 만든 것으로, Anthropic과 관련이 없고 Anthropic이 보증하지 않아요.

Clawd is Anthropic's character. This is an unofficial fan-made mod, not affiliated with or endorsed by Anthropic.

## 라이선스

코드는 [MIT 라이선스](LICENSE)예요. 자유롭게 쓰고, 고치고, 나눠도 돼요. Clawd 캐릭터는 Anthropic의 것이라 이 라이선스에 포함되지 않아요.

The code is under the [MIT License](LICENSE). The Clawd character belongs to Anthropic and is not covered by it.
