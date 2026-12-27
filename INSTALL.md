# Installing clawd-pet

These steps are written for an AI coding agent (Claude Code or another) that has been asked to install clawd-pet. People can follow them too.

clawd-pet is a mod for Claude Code: a folder of source files that Claude Code loads by itself from the skills folder. Nothing has to be built, and no setting has to be changed.

1. The folder it belongs in is `~/.claude/skills/clawd-pet` (on Windows `%USERPROFILE%\.claude\skills\clawd-pet`). Create `~/.claude/skills` if it is not there.
2. If that folder already exists, read its `.claude-plugin/plugin.json`.
   - If the `name` is `clawd-pet` and it is a git clone of this repository, update it with `git -C <folder> pull --ff-only` and go to step 4.
   - Otherwise stop and ask the person what to do with it. Do not overwrite or delete it.
3. Get the files: `git clone --depth 1 https://github.com/SteamPasswordStolez/clawd-pet <folder>`.
   Without git, download `https://github.com/SteamPasswordStolez/clawd-pet/archive/refs/heads/main.zip`, unpack it, and move the unpacked `clawd-pet-main` folder to `<folder>`.
4. Check that `<folder>/.claude-plugin/plugin.json` and `<folder>/hooks/hooks.json` exist, directly in that folder and not one level deeper.
5. Change nothing else: no settings files, no other folders.
6. Tell the person, in their language:
   - Clawd appears in sessions opened from now on, in the Code tab of the Claude desktop app, to the right of the message box (or on top of it in a narrow window). The terminal does not draw him.
   - `/clawd` hides him and calls him back, `/clawd 설정` opens his settings, and he can be dragged with the mouse. His texts are in Korean.
   - To remove him, delete the folder from step 1.
